package coldflow.server;

import coldflow.*;
import coldflow.database.*;
import coldflow.security.AuthManager;
import com.google.gson.*;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.*;

/**
 * Production JSON REST & SSE API Handler for ColdFlow Universal Platform.
 * Provides RBAC JWT authentication, optimistic concurrency & idempotency for offline sync,
 * centralized database persistence, real-time SSE broadcasting, data provenance tagging,
 * and full preservation of DSA (CO1-CO5), COA (CO1-CO4), Java OOP, and IoT analytics APIs.
 */
public class ColdFlowApiHandler implements HttpHandler {

    private static final int MAX_BODY_BYTES = 262_144; // 256 KB
    private static final int MAX_FREEZER_CAPACITY = 1000;
    private static final int MAX_CHILLER_CAPACITY = 1000;
    private static final int MAX_AMBIENT_CAPACITY = 1000;
    private static final long IDEMPOTENCY_TTL_MS = 10 * 60 * 1000L;

    private final FreezerZone freezer;
    private final ChillerZone chiller;
    private final AmbientZone ambient;
    private final InventoryManager inventory;
    private final SensorDatasetRepository sensorRepo;
    private final OperationsRepository opsRepo;
    private final AuthManager authManager;
    private final Gson gson;
    private final Gson sseGson;
    private final Runnable shutdownCallback;

    private final DispatchStack dispatchStack;
    private final InventoryHashTable inventoryHashTable;
    private final List<String> activeAlerts;
    private final double defaultPowerRateInr;
    private final Map<String, Map<String, Object>> alertStore = new ConcurrentHashMap<>();
    private final Map<String, CachedMutationResponse> idempotencyCache = new ConcurrentHashMap<>();

    private final Set<PrintWriter> sseClients = ConcurrentHashMap.newKeySet();
    private final ScheduledExecutorService sseScheduler;

    private static class CachedMutationResponse {
        final int statusCode;
        final String jsonBody;
        final long createdAt;

        CachedMutationResponse(int statusCode, String jsonBody) {
            this.statusCode = statusCode;
            this.jsonBody = jsonBody;
            this.createdAt = System.currentTimeMillis();
        }
    }

    public ColdFlowApiHandler(FreezerZone freezer, ChillerZone chiller, AmbientZone ambient,
                              InventoryManager inventory, Runnable shutdownCallback) {
        this.freezer = freezer;
        this.chiller = chiller;
        this.ambient = ambient;
        this.inventory = inventory;
        this.sensorRepo = new SensorDatasetRepository();
        this.opsRepo = new OperationsRepository();
        this.authManager = new AuthManager();
        this.dispatchStack = new DispatchStack();
        this.inventoryHashTable = new InventoryHashTable(16);
        this.activeAlerts = new ArrayList<>();
        this.defaultPowerRateInr = ConfigManager.getDouble("COLDFLOW_POWER_RATE_INR", 8.50);

        this.inventoryHashTable.syncFromBatches(inventory.getAllBatches());
        this.opsRepo.loadActiveDispatchStack(this.dispatchStack);
        this.opsRepo.loadAlerts(this.alertStore);

        this.sseScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "ColdFlow-SSE-Push");
            t.setDaemon(true);
            return t;
        });
        this.sseScheduler.scheduleAtFixedRate(this::pushPeriodicSseTelemetry, 1500, 1500, TimeUnit.MILLISECONDS);

        this.gson = new GsonBuilder()
                .registerTypeAdapter(LocalDate.class, (JsonSerializer<LocalDate>) (src, type, ctx) -> new JsonPrimitive(src.toString()))
                .registerTypeAdapter(LocalDate.class, (JsonDeserializer<LocalDate>) (json, type, ctx) -> LocalDate.parse(json.getAsString()))
                .registerTypeAdapter(LocalDateTime.class, (JsonSerializer<LocalDateTime>) (src, type, ctx) -> new JsonPrimitive(src.toString()))
                .registerTypeAdapter(LocalDateTime.class, (JsonDeserializer<LocalDateTime>) (json, type, ctx) -> LocalDateTime.parse(json.getAsString()))
                .setPrettyPrinting()
                .create();
        this.sseGson = new GsonBuilder()
                .registerTypeAdapter(LocalDate.class, (JsonSerializer<LocalDate>) (src, type, ctx) -> new JsonPrimitive(src.toString()))
                .registerTypeAdapter(LocalDate.class, (JsonDeserializer<LocalDate>) (json, type, ctx) -> LocalDate.parse(json.getAsString()))
                .registerTypeAdapter(LocalDateTime.class, (JsonSerializer<LocalDateTime>) (src, type, ctx) -> new JsonPrimitive(src.toString()))
                .registerTypeAdapter(LocalDateTime.class, (JsonDeserializer<LocalDateTime>) (json, type, ctx) -> LocalDateTime.parse(json.getAsString()))
                .create();
        this.shutdownCallback = shutdownCallback;

        SystemLogger.log("INFO", "SERVER", "ColdFlowApiHandler initialized (Auth=" + authManager.isAuthEnabled() + ")");
    }

    private boolean isProductionMode() {
        return ConfigManager.isProductionMode();
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
        String path = exchange.getRequestURI().getPath();

        applySecurityAndCorsHeaders(exchange);

        if ("OPTIONS".equals(method)) {
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
            return;
        }

        try {
            // Public endpoints (no JWT required)
            switch (path) {
                case "/api/health":
                    handleHealth(exchange);
                    return;
                case "/api/heartbeat":
                    handleHeartbeat(exchange);
                    return;
                case "/api/auth/status":
                    handleAuthStatus(exchange);
                    return;
                case "/api/auth/login":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    handleAuthLogin(exchange);
                    return;
                case "/api/auth/register-initial-admin":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    handleRegisterInitialAdmin(exchange);
                    return;
                case "/api/shutdown":
                    if (isProductionMode()) {
                        exchange.sendResponseHeaders(404, -1);
                        exchange.close();
                        return;
                    }
                    handleShutdown(exchange);
                    return;
                case "/api/java/launch-swing":
                    if (isProductionMode()) {
                        exchange.sendResponseHeaders(404, -1);
                        exchange.close();
                        return;
                    }
                    break;
                default:
                    break;
            }

            // Authenticate all protected endpoints
            AuthManager.AuthSession session = resolveSession(exchange, path);
            if (session == null) {
                sendError(exchange, 401, "Authentication required. Provide a valid Bearer token.");
                return;
            }

            switch (path) {
                case "/api/auth/me":
                    handleAuthMe(exchange, session);
                    break;
                case "/api/auth/sse-ticket":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    handleCreateSseTicket(exchange, session);
                    break;
                case "/api/auth/users":
                    if (!requireRole(exchange, session, AuthManager.Role.ADMIN)) return;
                    if ("GET".equals(method)) handleListUsers(exchange);
                    else if ("POST".equals(method)) handleCreateUser(exchange);
                    else sendError(exchange, 405, "Method not allowed");
                    break;
                case "/api/overview":
                    handleOverview(exchange);
                    break;
                case "/api/zones":
                    handleZones(exchange);
                    break;
                case "/api/zones/target":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleUpdateZoneTarget(exchange, session);
                    break;
                case "/api/simulation/cycle":
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleSimulationCycle(exchange);
                    break;
                case "/api/simulation/breach":
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleSimulationBreach(exchange);
                    break;
                case "/api/inventory":
                    if ("GET".equals(method)) {
                        handleGetInventory(exchange);
                    } else if ("POST".equals(method)) {
                        if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                        handleAddBatch(exchange);
                    } else {
                        sendError(exchange, 405, "Method not allowed");
                    }
                    break;
                case "/api/inventory/sync":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    handleSyncInventory(exchange);
                    break;
                case "/api/inventory/dispatch":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleDispatchBatch(exchange, session);
                    break;
                case "/api/inventory/update":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleUpdateQuantity(exchange);
                    break;
                case "/api/inventory/delete":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleDeleteBatch(exchange);
                    break;
                case "/api/dispatches":
                    handleGetDispatches(exchange);
                    break;
                case "/api/sensors/summary":
                    handleSensorSummary(exchange);
                    break;
                case "/api/sensors/downsampled":
                    handleSensorDownsampled(exchange);
                    break;
                case "/api/sensors/paginated":
                    handleSensorPaginated(exchange);
                    break;
                case "/api/sensors/anomalies":
                    handleSensorAnomalies(exchange);
                    break;
                case "/api/sensors/forecast":
                    handleSensorForecast(exchange);
                    break;
                case "/api/sensors/ingest":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleSensorIngest(exchange);
                    break;
                case "/api/reports/summary":
                    handleReportsSummary(exchange);
                    break;
                case "/api/export/audit":
                    handleExportAudit(exchange);
                    break;
                case "/api/dsa/state":
                    handleDsaState(exchange);
                    break;
                case "/api/dsa/undo-dispatch":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleUndoDispatch(exchange);
                    break;
                case "/api/dsa/search":
                    handleDsaSearch(exchange);
                    break;
                case "/api/dsa/sort":
                    handleDsaSort(exchange);
                    break;
                case "/api/dsa/hash-lookup":
                    handleDsaHashLookup(exchange);
                    break;
                case "/api/dsa/benchmark":
                    handleDsaBenchmark(exchange);
                    break;
                case "/api/coa/state":
                    handleCoaState(exchange);
                    break;
                case "/api/logs":
                    handleLogs(exchange);
                    break;
                case "/api/java/launch-swing":
                    if (!requireRole(exchange, session, AuthManager.Role.ADMIN)) return;
                    handleLaunchSwing(exchange);
                    break;
                case "/api/stream":
                    handleStream(exchange);
                    break;
                case "/api/alerts":
                    handleGetAlerts(exchange);
                    break;
                case "/api/alerts/acknowledge":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleAcknowledgeAlert(exchange, session);
                    break;
                case "/api/alerts/resolve":
                    if (!"POST".equals(method)) { sendError(exchange, 405, "Method not allowed"); return; }
                    if (!requireRole(exchange, session, AuthManager.Role.OPERATOR)) return;
                    handleResolveAlert(exchange, session);
                    break;
                default:
                    sendError(exchange, 404, "API endpoint not found: " + path);
                    break;
            }
        } catch (PayloadTooLargeException ptle) {
            sendError(exchange, 413, ptle.getMessage());
        } catch (Exception ex) {
            ex.printStackTrace();
            SystemLogger.log("ERROR", "SERVER", "Exception handling " + path + ": " + ex.getMessage());
            sendError(exchange, 500, "Internal Server Error: " + ex.getMessage());
        }
    }

    private void applySecurityAndCorsHeaders(HttpExchange exchange) {
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.getResponseHeaders().set("X-Frame-Options", "SAMEORIGIN");
        exchange.getResponseHeaders().set("Referrer-Policy", "strict-origin-when-cross-origin");

        String origin = exchange.getRequestHeaders().getFirst("Origin");
        List<String> configuredOrigins = ConfigManager.getList("COLDFLOW_CORS_ORIGINS");
        boolean wildcard = configuredOrigins.contains("*");
        boolean production = isProductionMode();

        if (origin != null && !origin.isBlank()) {
            if (wildcard || isOriginAllowed(exchange, origin, configuredOrigins, production)) {
                exchange.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
                exchange.getResponseHeaders().set("Vary", "Origin");
            }
        } else if (!production && (wildcard || configuredOrigins.isEmpty())) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        }

        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE");
        String reqHeaders = exchange.getRequestHeaders().getFirst("Access-Control-Request-Headers");
        if (reqHeaders != null && !reqHeaders.isBlank()) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", reqHeaders);
        } else {
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers",
                    "Content-Type, Authorization, X-Requested-With, X-Client-Mutation-Id, Accept, Origin, Range");
        }
        exchange.getResponseHeaders().set("Access-Control-Expose-Headers", "X-ColdFlow-Data-Source, X-ColdFlow-Telemetry-Mode");
        exchange.getResponseHeaders().set("Access-Control-Max-Age", "86400");
    }

    static boolean isStaticCorsAllowed(HttpExchange exchange, String origin) {
        List<String> configured = ConfigManager.getList("COLDFLOW_CORS_ORIGINS");
        if (configured.contains("*")) return true;
        return isOriginAllowed(exchange, origin, configured, ConfigManager.isProductionMode());
    }

    private static boolean isOriginAllowed(HttpExchange exchange, String origin,
                                           List<String> configured, boolean production) {
        String lower = origin.toLowerCase(Locale.ROOT);
        for (String allowed : configured) {
            if (allowed.equalsIgnoreCase(origin)) return true;
        }
        // Same-origin check against HTTP Host header (supports Render HTTPS & custom domains)
        String hostHdr = exchange.getRequestHeaders().getFirst("Host");
        if (hostHdr != null && !hostHdr.isBlank()) {
            String hostLower = hostHdr.trim().toLowerCase(Locale.ROOT);
            if (lower.equals("https://" + hostLower) || lower.equals("http://" + hostLower)) {
                return true;
            }
        }
        // In production with no explicit COLDFLOW_CORS_ORIGINS, default to same-origin only
        if (production) {
            return false;
        }
        return lower.startsWith("http://localhost") || lower.startsWith("https://localhost")
                || lower.startsWith("http://127.0.0.1") || lower.startsWith("https://127.0.0.1")
                || lower.equals("capacitor://localhost") || lower.equals("ionic://localhost")
                || lower.equals("coldflow://app");
    }

    private AuthManager.AuthSession resolveSession(HttpExchange exchange, String path) {
        if (!authManager.isAuthEnabled()) {
            return new AuthManager.AuthSession("local-operator", "Local Operator", AuthManager.Role.ADMIN,
                    System.currentTimeMillis() / 1000L + 3600L);
        }

        String authHeader = exchange.getRequestHeaders().getFirst("Authorization");
        if (authHeader != null && authHeader.regionMatches(true, 0, "Bearer ", 0, 7)) {
            String token = authHeader.substring(7).trim();
            AuthManager.AuthSession session = authManager.verifyToken(token);
            if (session != null) return session;
        }

        if ("/api/stream".equals(path) || "/api/export/audit".equals(path)) {
            Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
            String ticket = params.get("ticket");
            if (ticket != null && !ticket.isBlank()) {
                return authManager.consumeSseTicket(ticket);
            }
        }
        return null;
    }

    private boolean requireRole(HttpExchange exchange, AuthManager.AuthSession session, AuthManager.Role required) throws IOException {
        if (session != null && session.role.satisfies(required)) {
            return true;
        }
        sendError(exchange, 403, "Forbidden: " + required.name() + " role is required for this operation.");
        return false;
    }

    // =========================================================================
    // Authentication & User Management Endpoints
    // =========================================================================

    private void handleAuthStatus(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("authEnabled", authManager.isAuthEnabled());
        resp.put("initialized", authManager.hasAnyUsers());
        resp.put("databaseConnected", DatabaseManager.isConnected());
        resp.put("version", "3.0.0");
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleAuthLogin(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;
        String username = getOptionalString(json, "username");
        String password = getOptionalString(json, "password");
        if (username.isEmpty() || password.isEmpty()) {
            sendError(exchange, 400, "Username and password are required.");
            return;
        }
        AuthManager.AuthSession session = authManager.authenticate(username, password);
        if (session == null) {
            SystemLogger.log("WARN", "SECURITY", "Failed login attempt for user '" + username + "'");
            sendError(exchange, 401, "Invalid username or password.");
            return;
        }
        String token = authManager.issueToken(session);
        SystemLogger.log("SUCCESS", "SECURITY", "User '" + session.username + "' authenticated (" + session.role.name() + ")");
        sendJsonResponse(exchange, 200, buildAuthResponse(session, token));
    }

    private void handleRegisterInitialAdmin(HttpExchange exchange) throws IOException {
        if (authManager.hasAnyUsers()) {
            sendError(exchange, 403, "Initial setup already completed. Please sign in with an existing account.");
            return;
        }
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;
        String username = getOptionalString(json, "username");
        String displayName = getOptionalString(json, "displayName");
        String password = getOptionalString(json, "password");
        try {
            AuthManager.UserRecord user = authManager.registerInitialAdmin(username, displayName, password);
            AuthManager.AuthSession session = authManager.authenticate(user.username, password);
            String token = authManager.issueToken(session);
            sendJsonResponse(exchange, 201, buildAuthResponse(session, token));
        } catch (IllegalArgumentException | IllegalStateException ex) {
            sendError(exchange, 400, ex.getMessage());
        }
    }

    private Map<String, Object> buildAuthResponse(AuthManager.AuthSession session, String token) {
        Map<String, Object> userMap = new LinkedHashMap<>();
        userMap.put("username", session.username);
        userMap.put("displayName", session.displayName);
        userMap.put("role", session.role.name());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("token", token);
        resp.put("expiresAtEpochSec", session.expiresAtEpochSec);
        resp.put("user", userMap);
        return resp;
    }

    private void handleAuthMe(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        Map<String, Object> userMap = new LinkedHashMap<>();
        userMap.put("username", session.username);
        userMap.put("displayName", session.displayName);
        userMap.put("role", session.role.name());
        userMap.put("expiresAtEpochSec", session.expiresAtEpochSec);
        sendJsonResponse(exchange, 200, Map.of("authenticated", true, "user", userMap));
    }

    private void handleCreateSseTicket(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        String ticket = authManager.createSseTicket(session);
        sendJsonResponse(exchange, 200, Map.of("ticket", ticket, "expiresInSeconds", 60));
    }

    private void handleListUsers(HttpExchange exchange) throws IOException {
        sendJsonResponse(exchange, 200, Map.of("users", authManager.listUsersSafe()));
    }

    private void handleCreateUser(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;
        String username = getOptionalString(json, "username");
        String displayName = getOptionalString(json, "displayName");
        String password = getOptionalString(json, "password");
        AuthManager.Role role = AuthManager.Role.parse(getOptionalString(json, "role"));
        try {
            AuthManager.UserRecord user = authManager.createUser(username, displayName, role, password);
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("success", true);
            resp.put("user", Map.of("username", user.username, "displayName", user.displayName, "role", user.role.name()));
            sendJsonResponse(exchange, 201, resp);
        } catch (IllegalArgumentException | IllegalStateException ex) {
            sendError(exchange, 400, ex.getMessage());
        }
    }

    // =========================================================================
    // Health, Overview, Zones & Simulation
    // =========================================================================

    private void handleHealth(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("status", "ONLINE");
        resp.put("version", "3.0.0");
        resp.put("timestamp", System.currentTimeMillis());
        resp.put("cppEngineMode", CppBridge.getExecutionMode());
        resp.put("cppLastError", CppBridge.getLastErrorResult());
        resp.put("cppLastCooling", CppBridge.getLastCoolingResult());
        resp.put("cppLastRunTimestamp", CppBridge.getLastRunTimestamp());
        resp.put("batchCount", inventory.getBatchCount());
        resp.put("databaseConnected", DatabaseManager.isConnected());
        resp.put("databaseConfigured", DatabaseManager.isConfigured());
        resp.put("inventoryStorageMode", inventory.isUsingFallbackDemoData() ? "IN_MEMORY_FALLBACK" : "SUPABASE_POSTGRESQL");
        resp.put("telemetrySource", resolveOverallTelemetrySource());
        resp.put("isSimulatedTelemetry", isAnyZoneSimulated());
        resp.put("authEnabled", authManager.isAuthEnabled());
        resp.put("authInitialized", authManager.hasAnyUsers());
        String dbErr = DatabaseManager.getLastError();
        if (dbErr != null && !dbErr.isEmpty()) {
            resp.put("databaseError", dbErr);
        }
        resp.put("dispatchStackDepth", dispatchStack.size());
        resp.put("hashTableElements", inventory.getBatchCount());
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleOverview(HttpExchange exchange) throws IOException {
        List<Batch> batches = inventory.getAllBatches();
        int totalUnits = 0;
        for (Batch b : batches) totalUnits += Math.max(0, b.getQuantity());

        int expiringSoon = inventory.getBatchesExpiringSoon().size();
        int expired = inventory.getExpiredBatches().size();
        int lowStock = inventory.getLowStockBatches().size();

        List<StorageZone> zones = List.of(freezer, chiller, ambient);
        int safeZones = 0;
        int alertZones = 0;
        int activeCompressors = 0;
        double totalKwh = 0.0;
        for (StorageZone z : zones) {
            if ("NORMAL".equals(z.getStatus())) safeZones++; else alertZones++;
            if (z.isCompressorOn()) activeCompressors++;
            totalKwh += z.getRegisters().getR4();
        }

        Map<String, Object> alertsPayload = buildAlertsPayload();
        long unreadAlerts = ((Number) alertsPayload.get("unreadCount")).longValue();
        long totalAlerts = ((Number) alertsPayload.get("totalCount")).longValue();

        SensorSlice<SensorDatasetRepository.SensorSummary> sensorSlice = resolveSensorSummaries();
        long totalSensorRecords = 0;
        for (SensorDatasetRepository.SensorSummary s : sensorSlice.data) {
            totalSensorRecords += s.totalRecords;
        }

        Map<String, Object> overview = new LinkedHashMap<>();
        overview.put("timestamp", System.currentTimeMillis());
        overview.put("totalBatches", batches.size());
        overview.put("totalUnits", totalUnits);
        overview.put("expiringSoonCount", expiringSoon);
        overview.put("expiredCount", expired);
        overview.put("lowStockCount", lowStock);
        overview.put("activeZones", zones.size());
        overview.put("zonesSafeCount", safeZones);
        overview.put("zonesAlertCount", alertZones);
        overview.put("activeCompressorsCount", activeCompressors);
        overview.put("totalEnergyKwh", Math.round(totalKwh * 100.0) / 100.0);
        overview.put("totalEnergyCostInr", Math.round(totalKwh * defaultPowerRateInr * 100.0) / 100.0);
        overview.put("powerRateInr", defaultPowerRateInr);
        overview.put("unreadAlertsCount", unreadAlerts);
        overview.put("totalAlertsCount", totalAlerts);
        overview.put("dispatchStackDepth", dispatchStack.size());
        overview.put("recentDispatchesCount", opsRepo.getRecentDispatches(50).size());
        overview.put("nextFefoBatch", inventory.getNextBatch());
        overview.put("databaseConnected", DatabaseManager.isConnected());
        overview.put("cppEngineMode", CppBridge.getExecutionMode());
        overview.put("telemetrySource", resolveOverallTelemetrySource());
        overview.put("isSimulatedTelemetry", isAnyZoneSimulated());
        overview.put("inventoryStorageMode", inventory.isUsingFallbackDemoData() ? "IN_MEMORY_FALLBACK" : "SUPABASE_POSTGRESQL");
        overview.put("lastSyncEpochMs", inventory.getLastSyncEpochMs());
        overview.put("sensorDatasetSource", sensorSlice.dataSource);
        overview.put("sensorTotalRecords", totalSensorRecords);
        overview.put("sensorNodeCount", sensorSlice.data.size());
        overview.put("connectedSseClients", sseClients.size());
        sendJsonResponse(exchange, 200, overview);
    }

    private String resolveOverallTelemetrySource() {
        boolean anyHw = freezer.hasRecentHardwareTelemetry()
                || chiller.hasRecentHardwareTelemetry()
                || ambient.hasRecentHardwareTelemetry();
        boolean allHw = freezer.hasRecentHardwareTelemetry()
                && chiller.hasRecentHardwareTelemetry()
                && ambient.hasRecentHardwareTelemetry();
        if (allHw) return "HARDWARE_SENSOR";
        if (anyHw) return "HYBRID_HARDWARE_AND_SIMULATION";
        return "DIGITAL_TWIN_SIMULATION";
    }

    private boolean isAnyZoneSimulated() {
        return freezer.isTelemetrySimulated() || chiller.isTelemetrySimulated() || ambient.isTelemetrySimulated();
    }

    private void handleZones(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        double rate = defaultPowerRateInr;
        if (params.containsKey("rate")) {
            try {
                double parsed = Double.parseDouble(params.get("rate"));
                if (parsed > 0 && parsed <= 1000) rate = parsed;
            } catch (NumberFormatException ignored) {}
        }
        exchange.getResponseHeaders().set("X-ColdFlow-Telemetry-Mode", resolveOverallTelemetrySource());
        sendJsonResponse(exchange, 200, getZonesList(rate));
    }

    private void handleUpdateZoneTarget(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;
        String zoneName = getOptionalString(json, "zoneName");
        if (!json.has("targetTemperature") || json.get("targetTemperature").isJsonNull()) {
            sendError(exchange, 400, "Missing required fields: zoneName, targetTemperature.");
            return;
        }
        double targetTemp;
        try {
            targetTemp = json.get("targetTemperature").getAsDouble();
        } catch (Exception ex) {
            sendError(exchange, 400, "Invalid targetTemperature.");
            return;
        }
        if (!Double.isFinite(targetTemp) || targetTemp < -40.0 || targetTemp > 45.0) {
            sendError(exchange, 400, "targetTemperature must be between -40.0°C and +45.0°C.");
            return;
        }
        StorageZone zone = resolveZone(zoneName);
        if (zone == null) {
            sendError(exchange, 400, "Invalid zoneName. Expected Freezer, Chiller, or Ambient.");
            return;
        }
        zone.setTargetTemperature(targetTemp);
        boolean persisted = opsRepo.updateZoneTargetTemperature(zone.getZoneName(), targetTemp);
        SystemLogger.log("INFO", "ZONE", session.username + " updated " + zone.getZoneName() + " target to " + targetTemp + "°C");
        broadcastSse("zone_update", getZonesList());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("persistedToDatabase", persisted);
        resp.put("zone", getZoneData(zone, defaultPowerRateInr));
        sendJsonResponse(exchange, 200, resp);
    }

    private StorageZone resolveZone(String zoneName) {
        if (zoneName == null) return null;
        if ("Freezer".equalsIgnoreCase(zoneName.trim())) return freezer;
        if ("Chiller".equalsIgnoreCase(zoneName.trim())) return chiller;
        if ("Ambient".equalsIgnoreCase(zoneName.trim())) return ambient;
        return null;
    }

    private List<Map<String, Object>> getZonesList() {
        return getZonesList(defaultPowerRateInr);
    }

    private List<Map<String, Object>> getZonesList(double powerRateInr) {
        List<Map<String, Object>> zones = new ArrayList<>(3);
        zones.add(getZoneData(freezer, powerRateInr));
        zones.add(getZoneData(chiller, powerRateInr));
        zones.add(getZoneData(ambient, powerRateInr));
        return zones;
    }

    private int getZoneMaxCapacity(String zoneName) {
        if ("Freezer".equalsIgnoreCase(zoneName)) return MAX_FREEZER_CAPACITY;
        if ("Chiller".equalsIgnoreCase(zoneName)) return MAX_CHILLER_CAPACITY;
        if ("Ambient".equalsIgnoreCase(zoneName)) return MAX_AMBIENT_CAPACITY;
        return -1;
    }

    private boolean isValidZoneName(String zoneName) {
        return getZoneMaxCapacity(zoneName) >= 0;
    }

    private int getZoneUsedUnits(String zoneName) {
        int sum = 0;
        for (Batch b : inventory.getAllBatches()) {
            if (b.getZoneName() != null && b.getZoneName().equalsIgnoreCase(zoneName)) {
                sum += Math.max(0, b.getQuantity());
            }
        }
        return sum;
    }

    private Map<String, Object> getZoneData(StorageZone zone) {
        return getZoneData(zone, defaultPowerRateInr);
    }

    private Map<String, Object> getZoneData(StorageZone zone, double powerRateInr) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("zoneName", zone.getZoneName());
        map.put("targetTemperature", zone.getTargetTemperature());
        map.put("currentTemperature", zone.getCurrentTemperature());
        map.put("humidity", zone.getLastHumidity());
        map.put("status", zone.getStatus());
        map.put("compressorOn", zone.isCompressorOn());
        map.put("temperatureSafe", zone.isTemperatureSafe());
        map.put("telemetrySource", zone.getTelemetrySource());
        map.put("isSimulated", zone.isTelemetrySimulated());

        if (zone instanceof RefrigeratedZone rz) {
            map.put("minimumTemperature", rz.getMinimumTemperature());
            map.put("maximumTemperature", rz.getMaximumTemperature());
        } else if (zone instanceof ChillerZone cz) {
            map.put("minimumTemperature", cz.getMinimumTemperature());
            map.put("maximumTemperature", cz.getMaximumTemperature());
        } else if (zone instanceof AmbientZone az) {
            map.put("minimumTemperature", az.getMinimumTemperature());
            map.put("maximumTemperature", az.getMaximumTemperature());
        }

        int usedUnits = getZoneUsedUnits(zone.getZoneName());
        int maxCap = getZoneMaxCapacity(zone.getZoneName());
        int remaining = Math.max(0, maxCap - usedUnits);
        double occPct = maxCap > 0 ? Math.round((usedUnits * 1000.0) / maxCap) / 10.0 : 0.0;
        map.put("usedUnits", usedUnits);
        map.put("maxCapacity", maxCap);
        map.put("remainingUnits", remaining);
        map.put("occupancyPercent", occPct);

        RegisterBank regs = zone.getRegisters();
        double kwh = Math.round(regs.getR4() * 100.0) / 100.0;
        double costInr = Math.round(kwh * powerRateInr * 100.0) / 100.0;
        double dutyPct = zone.getCompressorDutyCyclePercent();
        double idleFraction = Math.max(0.0, (100.0 - dutyPct) / 100.0);
        double baselineKwh = kwh > 0 ? (kwh / Math.max(0.15, dutyPct / 100.0)) : 0.0;
        double savingsKwh = Math.round(Math.max(0.0, baselineKwh - kwh) * idleFraction * 100.0) / 100.0;
        double savingsInr = Math.round(savingsKwh * powerRateInr * 100.0) / 100.0;

        map.put("energyKwh", kwh);
        map.put("energyRateInr", powerRateInr);
        map.put("energyCostInr", costInr);
        map.put("compressorDutyCyclePercent", dutyPct);
        map.put("hysteresisSavingsKwh", savingsKwh);
        map.put("hysteresisSavingsInr", savingsInr);

        Map<String, Object> regMap = new LinkedHashMap<>();
        regMap.put("R0_target", regs.getR0());
        regMap.put("R1_current", regs.getR1());
        regMap.put("R2_error", regs.getR2());
        regMap.put("R3_control", regs.getR3());
        regMap.put("R4_energy", regs.getR4());
        regMap.put("R0_Target", regs.getR0());
        regMap.put("R1_Current", regs.getR1());
        regMap.put("R2_Error", regs.getR2());
        regMap.put("R3_ControlStatus", regs.getR3());
        regMap.put("R4_EnergyKWh", regs.getR4());
        map.put("registers", regMap);

        return map;
    }

    private void handleSimulationCycle(HttpExchange exchange) throws IOException {
        freezer.runCycle();
        chiller.runCycle();
        ambient.runCycle();

        SystemLogger.log("INFO", "ALU", String.format("Simulation cycle complete: Freezer=%.1f°C, Chiller=%.1f°C, Ambient=%.1f°C",
                freezer.getCurrentTemperature(), chiller.getCurrentTemperature(), ambient.getCurrentTemperature()));

        broadcastSse("simulation_cycle", getZonesList());
        handleZones(exchange);
    }

    // =========================================================================
    // Inventory, Sync & FEFO Dispatch
    // =========================================================================

    private void handleGetInventory(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        if ("true".equalsIgnoreCase(params.get("sync"))) {
            inventory.refreshFromDatabaseIfConnected();
        }
        List<Batch> batches = inventory.getAllBatches();
        inventoryHashTable.syncFromBatches(batches);
        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source",
                inventory.isUsingFallbackDemoData() ? "IN_MEMORY_FALLBACK" : "SUPABASE_POSTGRESQL");
        sendJsonResponse(exchange, 200, batches);
    }

    private void handleSyncInventory(HttpExchange exchange) throws IOException {
        boolean refreshed = inventory.refreshFromDatabaseIfConnected();
        List<Batch> batches = inventory.getAllBatches();
        inventoryHashTable.syncFromBatches(batches);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("syncedFromDatabase", refreshed);
        resp.put("storageMode", inventory.isUsingFallbackDemoData() ? "IN_MEMORY_FALLBACK" : "SUPABASE_POSTGRESQL");
        resp.put("lastSyncEpochMs", inventory.getLastSyncEpochMs());
        resp.put("batches", batches);
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleAddBatch(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;

        String mutationId = extractMutationId(exchange, json);
        if (serveCachedIdempotentResponse(exchange, mutationId)) return;

        if (!json.has("batchId") || json.get("batchId").isJsonNull()
                || !json.has("productName") || json.get("productName").isJsonNull()
                || !json.has("quantity") || json.get("quantity").isJsonNull()
                || !json.has("expiryDate") || json.get("expiryDate").isJsonNull()
                || !json.has("zoneName") || json.get("zoneName").isJsonNull()) {
            sendError(exchange, 400, "Missing required fields: batchId, productName, quantity, expiryDate, zoneName.");
            return;
        }

        String batchId = json.get("batchId").getAsString().trim();
        String productName = json.get("productName").getAsString().trim();
        int quantity;
        try {
            quantity = json.get("quantity").getAsInt();
        } catch (Exception ex) {
            sendError(exchange, 400, "Invalid quantity: must be an integer.");
            return;
        }
        String expiryStr = json.get("expiryDate").getAsString().trim();
        String zoneName = json.get("zoneName").getAsString().trim();

        if (batchId.isEmpty() || productName.isEmpty() || quantity <= 0 || zoneName.isEmpty()) {
            sendError(exchange, 400, "Invalid batch details: batchId, productName, and zoneName must be non-empty, quantity > 0");
            return;
        }
        if (batchId.length() > 48 || productName.length() > 100) {
            sendError(exchange, 400, "batchId max length is 48 and productName max length is 100.");
            return;
        }

        if (inventory.searchBatch(batchId) != null) {
            sendError(exchange, 409, "Conflict: Batch ID already exists: " + batchId);
            return;
        }

        LocalDate expiryDate = parseFlexibleDate(expiryStr);
        if (expiryDate == null) {
            sendError(exchange, 400, "Invalid expiry date format: '" + expiryStr + "'. Expected YYYY-MM-DD or DD/MM/YYYY");
            return;
        }

        if (!isValidZoneName(zoneName)) {
            sendError(exchange, 400, "Invalid zone name: " + zoneName + ". Valid zones are Freezer, Chiller, and Ambient.");
            return;
        }

        int usedUnits = getZoneUsedUnits(zoneName);
        int maxCap = getZoneMaxCapacity(zoneName);
        if (usedUnits + quantity > maxCap) {
            int remaining = Math.max(0, maxCap - usedUnits);
            sendError(exchange, 400, String.format(
                    "Zone capacity exceeded for %s: %d/%d units used, cannot add %d units (only %d remaining).",
                    zoneName, usedUnits, maxCap, quantity, remaining));
            return;
        }

        Batch batch = new Batch(batchId, productName, quantity, expiryDate, zoneName);
        if (!inventory.tryAddBatch(batch)) {
            sendError(exchange, 500, "Failed to save batch to database.");
            return;
        }

        inventoryHashTable.put(batch);
        SystemLogger.log("SUCCESS", "DB", "Inbound Batch " + batchId + " added to " + zoneName + " and synced to FEFOHeap/HashTable");
        broadcastSse("inventory_add", batch);

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("message", "Batch " + batchId + " added successfully.");
        resp.put("persistedToDatabase", DatabaseManager.isConnected());
        resp.put("batch", batch);
        cacheAndSendJson(exchange, 201, resp, mutationId);
    }

    private void handleDispatchBatch(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        String body = readRequestBody(exchange);
        String targetBatchId = null;
        String mutationId = exchange.getRequestHeaders().getFirst("X-Client-Mutation-Id");
        if (body != null && !body.isBlank()) {
            try {
                JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                if (json.has("batchId") && !json.get("batchId").isJsonNull()) {
                    targetBatchId = json.get("batchId").getAsString().trim();
                }
                if ((mutationId == null || mutationId.isBlank()) && json.has("clientMutationId") && !json.get("clientMutationId").isJsonNull()) {
                    mutationId = json.get("clientMutationId").getAsString().trim();
                }
            } catch (Exception ignored) {}
        }

        if (serveCachedIdempotentResponse(exchange, mutationId)) return;

        Batch dispatched = (targetBatchId != null && !targetBatchId.isEmpty())
                ? inventory.dispatchBatch(targetBatchId)
                : inventory.dispatchNextBatch();

        Map<String, Object> resp = new LinkedHashMap<>();
        if (dispatched != null) {
            dispatchStack.push(dispatched);
            inventoryHashTable.remove(dispatched.getBatchId());
            opsRepo.recordDispatch(dispatched, session.username);

            SystemLogger.log("SUCCESS", "DSA", "FEFO Dispatched Batch: " + dispatched.getBatchId() +
                    " (" + dispatched.getProductName() + ") | Pushed to DispatchStack (depth: " + dispatchStack.size() + ")");

            resp.put("success", true);
            resp.put("batchId", dispatched.getBatchId());
            resp.put("message", "Dispatched batch: " + dispatched.getBatchId());
            resp.put("dispatchedBatch", dispatched);
            resp.put("remainingBatches", inventory.getBatchCount());
            resp.put("stackDepth", dispatchStack.size());
            broadcastSse("inventory_dispatch", dispatched);
            cacheAndSendJson(exchange, 200, resp, mutationId);
        } else {
            resp.put("success", false);
            resp.put("message", targetBatchId != null
                    ? ("Batch " + targetBatchId + " not found or already dispatched.")
                    : "No eligible unexpired batch available for dispatch.");
            sendJsonResponse(exchange, 200, resp);
        }
    }

    private void handleGetDispatches(HttpExchange exchange) throws IOException {
        List<Map<String, Object>> dbHistory = opsRepo.getRecentDispatches(100);
        if (!dbHistory.isEmpty()) {
            sendJsonResponse(exchange, 200, Map.of(
                    "dataSource", "SUPABASE_POSTGRESQL",
                    "stackDepth", dispatchStack.size(),
                    "dispatches", dbHistory
            ));
            return;
        }
        List<Map<String, Object>> memList = new ArrayList<>();
        for (DispatchStack.DispatchedRecord rec : dispatchStack.getHistory()) {
            Batch b = rec.getBatch();
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("batchId", b.getBatchId());
            m.put("productName", b.getProductName());
            m.put("quantity", b.getQuantity());
            m.put("expiryDate", b.getExpiryDate().toString());
            m.put("zoneName", b.getZoneName());
            m.put("dispatchedAt", rec.getDispatchTimestamp().toString());
            m.put("undone", false);
            memList.add(m);
        }
        sendJsonResponse(exchange, 200, Map.of(
                "dataSource", "IN_MEMORY_STACK",
                "stackDepth", dispatchStack.size(),
                "dispatches", memList
        ));
    }

    private void handleUndoDispatch(HttpExchange exchange) throws IOException {
        DispatchStack.DispatchedRecord lastRecord = dispatchStack.pop();
        Map<String, Object> resp = new LinkedHashMap<>();
        if (lastRecord == null || lastRecord.getBatch() == null) {
            resp.put("success", false);
            resp.put("message", "Undo failed: Dispatch history stack is empty.");
            sendJsonResponse(exchange, 200, resp);
            return;
        }

        Batch batchToRestore = lastRecord.getBatch();
        boolean restored = inventory.tryAddBatch(batchToRestore);
        if (restored) {
            inventoryHashTable.put(batchToRestore);
            opsRepo.markDispatchUndone(batchToRestore.getBatchId());
            SystemLogger.log("SUCCESS", "DSA", "Undo Last Dispatch successful: Restored Batch " +
                    batchToRestore.getBatchId() + " to inventory and FEFO Heap");

            resp.put("success", true);
            resp.put("message", "Successfully undid last dispatch. Restored batch: " + batchToRestore.getBatchId());
            resp.put("restoredBatch", batchToRestore);
            resp.put("remainingBatches", inventory.getBatchCount());
            resp.put("stackDepth", dispatchStack.size());
            broadcastSse("inventory_undo", batchToRestore);
            sendJsonResponse(exchange, 200, resp);
        } else {
            dispatchStack.push(batchToRestore);
            resp.put("success", false);
            resp.put("message", "Database restoration failed for Batch: " + batchToRestore.getBatchId());
            sendJsonResponse(exchange, 500, resp);
        }
    }

    private void handleUpdateQuantity(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;

        String mutationId = extractMutationId(exchange, json);
        if (serveCachedIdempotentResponse(exchange, mutationId)) return;

        if (!json.has("batchId") || json.get("batchId").isJsonNull()
                || !json.has("quantity") || json.get("quantity").isJsonNull()) {
            sendError(exchange, 400, "Missing required fields: batchId, quantity.");
            return;
        }
        String batchId = json.get("batchId").getAsString().trim();
        int quantity;
        Integer expectedQty = null;
        try {
            quantity = json.get("quantity").getAsInt();
            if (json.has("expectedQuantity") && !json.get("expectedQuantity").isJsonNull()) {
                expectedQty = json.get("expectedQuantity").getAsInt();
            }
        } catch (Exception ex) {
            sendError(exchange, 400, "Invalid quantity: must be an integer.");
            return;
        }

        if (batchId.isEmpty() || quantity < 0) {
            sendError(exchange, 400, "batchId must be non-empty and quantity cannot be negative");
            return;
        }

        InventoryManager.UpdateOutcome outcome = inventory.updateBatchQuantityStrict(batchId, quantity, expectedQty);
        switch (outcome.status) {
            case SUCCESS -> {
                Batch b = outcome.currentBatch;
                if (b != null) {
                    inventoryHashTable.put(b);
                    broadcastSse("inventory_update", b);
                }
                Map<String, Object> resp = new LinkedHashMap<>();
                resp.put("success", true);
                resp.put("batchId", batchId);
                resp.put("quantity", quantity);
                resp.put("persistedToDatabase", DatabaseManager.isConnected());
                resp.put("message", "Batch quantity updated successfully.");
                cacheAndSendJson(exchange, 200, resp, mutationId);
            }
            case CONFLICT -> {
                Map<String, Object> conflict = new LinkedHashMap<>();
                conflict.put("error", true);
                conflict.put("conflict", true);
                conflict.put("statusCode", 409);
                conflict.put("message", "Conflict: Batch " + batchId + " was modified by another client. Current quantity is "
                        + outcome.currentBatch.getQuantity() + ".");
                conflict.put("currentBatch", outcome.currentBatch);
                sendJsonResponse(exchange, 409, conflict);
            }
            case NOT_FOUND -> sendError(exchange, 404, "Batch not found: " + batchId);
            case INVALID_QUANTITY -> sendError(exchange, 400, "Invalid quantity.");
            case DATABASE_ERROR -> sendError(exchange, 500, "Database update failed for batch: " + batchId);
        }
    }

    private void handleDeleteBatch(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;

        String mutationId = extractMutationId(exchange, json);
        if (serveCachedIdempotentResponse(exchange, mutationId)) return;

        if (!json.has("batchId") || json.get("batchId").isJsonNull()) {
            sendError(exchange, 400, "Missing required field: batchId.");
            return;
        }
        String batchId = json.get("batchId").getAsString().trim();
        if (batchId.isEmpty()) {
            sendError(exchange, 400, "batchId must be non-empty.");
            return;
        }

        Batch deleted = inventory.deleteBatch(batchId);
        if (deleted != null) {
            inventoryHashTable.remove(batchId);
            broadcastSse("inventory_delete", Map.of("batchId", batchId));
            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("success", true);
            resp.put("message", "Batch " + batchId + " deleted successfully.");
            resp.put("deletedBatch", deleted);
            cacheAndSendJson(exchange, 200, resp, mutationId);
        } else {
            sendError(exchange, 404, "Batch not found: " + batchId);
        }
    }

    // =========================================================================
    // DSA State, Search, Sort, Hash & Benchmarks (CO1-CO5)
    // =========================================================================

    private void handleDsaState(HttpExchange exchange) throws IOException {
        Map<String, Object> data = new LinkedHashMap<>();

        CircularBuffer freezerBuffer = freezer.getTelemetryBuffer();
        List<Map<String, Object>> rollingReadings = new ArrayList<>();
        double sumTemp = 0;
        int bufSize = freezerBuffer.size();
        for (int i = 0; i < bufSize; i++) {
            TemperatureReading r = freezerBuffer.get(i);
            if (r != null) {
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("index", i);
                item.put("temperature", r.getTemperature());
                item.put("humidity", r.getHumidity());
                item.put("timestamp", r.getTimestamp());
                rollingReadings.add(item);
                sumTemp += r.getTemperature();
            }
        }
        Map<String, Object> co1Data = new LinkedHashMap<>();
        co1Data.put("capacity", freezerBuffer.capacity());
        co1Data.put("size", bufSize);
        co1Data.put("movingAverage", bufSize > 0 ? (sumTemp / bufSize) : 0.0);
        co1Data.put("readings", rollingReadings);
        data.put("co1_circular_buffer", co1Data);

        List<Batch> currentBatches = inventory.getAllBatches();
        Map<String, Object> co2Data = new LinkedHashMap<>();
        List<Map<String, Object>> sllList = new ArrayList<>();
        for (int i = 0; i < currentBatches.size(); i++) {
            Batch b = currentBatches.get(i);
            Map<String, Object> node = new LinkedHashMap<>();
            node.put("index", i);
            node.put("batchId", b.getBatchId());
            node.put("productName", b.getProductName());
            node.put("quantity", b.getQuantity());
            node.put("next", (i + 1 < currentBatches.size()) ? currentBatches.get(i + 1).getBatchId() : null);
            sllList.add(node);
        }
        co2Data.put("singlyLinkedList_BatchLedger", sllList);

        List<Map<String, Object>> dllList = new ArrayList<>();
        for (int i = 0; i < currentBatches.size(); i++) {
            Batch b = currentBatches.get(i);
            Map<String, Object> node = new LinkedHashMap<>();
            node.put("batchId", b.getBatchId());
            node.put("prev", (i > 0) ? currentBatches.get(i - 1).getBatchId() : null);
            node.put("next", (i + 1 < currentBatches.size()) ? currentBatches.get(i + 1).getBatchId() : null);
            dllList.add(node);
        }
        co2Data.put("doublyLinkedList_InventoryFlow", dllList);

        List<Map<String, Object>> cllList = new ArrayList<>();
        cllList.add(Map.of("zone", "Freezer", "temp", freezer.getCurrentTemperature(), "status", freezer.getStatus(), "next", "Chiller"));
        cllList.add(Map.of("zone", "Chiller", "temp", chiller.getCurrentTemperature(), "status", chiller.getStatus(), "next", "Ambient"));
        cllList.add(Map.of("zone", "Ambient", "temp", ambient.getCurrentTemperature(), "status", ambient.getStatus(), "next", "Freezer"));
        co2Data.put("circularLinkedList_ZoneMonitor", cllList);
        data.put("co2_linked_lists", co2Data);

        Map<String, Object> co3Data = new LinkedHashMap<>();
        co3Data.put("dispatchStackDepth", dispatchStack.size());
        co3Data.put("dispatchStackHistory", dispatchStack.getHistory());
        co3Data.put("fefoQueueNext", inventory.getNextDispatchBatch());
        co3Data.put("fefoQueueSnapshot", currentBatches);

        List<String> alerts = new ArrayList<>();
        for (Batch b : currentBatches) {
            if (b.getQuantity() <= 10) {
                alerts.add("LOW STOCK: Batch " + b.getBatchId() + " (" + b.getProductName() + ") has only " + b.getQuantity() + " units!");
            }
        }
        if (!freezer.isTemperatureSafe()) alerts.add("TEMP ALERT: Freezer zone temperature breached safe limits!");
        if (!chiller.isTemperatureSafe()) alerts.add("TEMP ALERT: Chiller zone temperature breached safe limits!");
        co3Data.put("alertQueue", alerts);
        data.put("co3_stack_queues", co3Data);

        Map<String, Object> co4Data = new LinkedHashMap<>();
        co4Data.put("totalInventoryItems", currentBatches.size());
        data.put("co4_search_sort", co4Data);

        inventoryHashTable.syncFromBatches(currentBatches);
        Map<String, Object> co5Data = new LinkedHashMap<>();
        co5Data.put("totalElements", currentBatches.size());
        co5Data.put("numBuckets", 16);
        co5Data.put("loadFactor", inventoryHashTable.getLoadFactor());
        co5Data.put("collisions", inventoryHashTable.getCollisionCount());
        co5Data.put("bucketLayout", inventoryHashTable.getBucketViews());
        data.put("co5_hash_table", co5Data);

        sendJsonResponse(exchange, 200, data);
    }

    private void handleDsaSearch(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String query = params.getOrDefault("query", "").trim();
        String type = params.getOrDefault("type", "linear").toLowerCase();

        List<Batch> list = inventory.getAllBatches();
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("query", query);
        resp.put("type", type);

        long startNs = System.nanoTime();
        int steps = 0;
        Batch found = null;

        if ("binary".equals(type)) {
            List<Batch> sortedById = new ArrayList<>(list);
            sortedById.sort(Comparator.comparing(Batch::getBatchId, String.CASE_INSENSITIVE_ORDER));
            int low = 0, high = sortedById.size() - 1;
            while (low <= high) {
                steps++;
                int mid = (low + high) >>> 1;
                Batch midVal = sortedById.get(mid);
                int cmp = midVal.getBatchId().compareToIgnoreCase(query);
                if (cmp < 0) low = mid + 1;
                else if (cmp > 0) high = mid - 1;
                else { found = midVal; break; }
            }

            if (found == null && !query.isEmpty()) {
                String qLower = query.toLowerCase();
                List<Batch> sortedByName = new ArrayList<>(list);
                sortedByName.sort(Comparator.comparing(Batch::getProductName, String.CASE_INSENSITIVE_ORDER));
                low = 0;
                high = sortedByName.size() - 1;
                while (low <= high) {
                    steps++;
                    int mid = (low + high) >>> 1;
                    Batch midVal = sortedByName.get(mid);
                    String pName = midVal.getProductName().toLowerCase();
                    if (pName.equals(qLower) || pName.startsWith(qLower)) { found = midVal; break; }
                    int cmp = pName.compareTo(qLower);
                    if (cmp < 0) low = mid + 1;
                    else high = mid - 1;
                }
                if (found == null) {
                    for (Batch b : sortedByName) {
                        steps++;
                        if (b.getProductName().toLowerCase().contains(qLower)) { found = b; break; }
                    }
                }
            }
        } else {
            for (Batch b : list) {
                steps++;
                if (b.getBatchId().equalsIgnoreCase(query) || b.getProductName().toLowerCase().contains(query.toLowerCase())) {
                    found = b;
                    break;
                }
            }
        }
        long elapsedNs = System.nanoTime() - startNs;

        resp.put("steps", steps);
        resp.put("elapsedNanoseconds", elapsedNs);
        resp.put("found", found != null);
        resp.put("record", found);
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleDsaSort(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String key = params.getOrDefault("key", "expiry").toLowerCase();

        List<Batch> list = new ArrayList<>(inventory.getAllBatches());
        long startNs = System.nanoTime();
        if ("quantity".equals(key)) list.sort(Comparator.comparingInt(Batch::getQuantity));
        else if ("batchid".equals(key) || "product".equals(key)) list.sort(Comparator.comparing(Batch::getBatchId));
        else list.sort(Comparator.comparing(Batch::getExpiryDate));
        long elapsedNs = System.nanoTime() - startNs;

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("sortKey", key);
        resp.put("elapsedNanoseconds", elapsedNs);
        resp.put("sortedCount", list.size());
        resp.put("sortedBatches", list);
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleDsaHashLookup(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String key = params.getOrDefault("key", "").trim();

        inventoryHashTable.syncFromBatches(inventory.getAllBatches());
        int bucket = inventoryHashTable.hash(key);
        String matchedBy = "batchId";
        InventoryHashTable.HashEntry entry = inventoryHashTable.getByBatchId(key);
        if (entry == null) {
            entry = inventoryHashTable.getByProductId(key);
            if (entry != null) {
                matchedBy = "productName";
                bucket = inventoryHashTable.hash(entry.batchId);
            }
        }

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("searchedKey", key);
        resp.put("matchedBy", matchedBy);
        resp.put("computedBucket", bucket);
        resp.put("found", entry != null);
        resp.put("entry", entry);
        resp.put("currentLoadFactor", inventoryHashTable.getLoadFactor());
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleCoaState(HttpExchange exchange) throws IOException {
        Map<String, Object> coa = new LinkedHashMap<>();

        double currentTemp = freezer.getCurrentTemperature();
        double targetTemp = freezer.getTargetTemperature();
        long currentTenths = Math.round(currentTemp * 10);
        long targetTenths = Math.round(targetTemp * 10);
        long errorTenths = currentTenths - targetTenths;
        boolean coolingOn = (errorTenths > 20);

        Map<String, Object> regs64 = new LinkedHashMap<>();
        regs64.put("architecture", "x86-64 (64-bit)");
        regs64.put("RAX_targetTemp", targetTenths);
        regs64.put("RBX_currentTemp", currentTenths);
        regs64.put("RCX_error", errorTenths);
        regs64.put("RDX_coolingStatus", coolingOn ? 1L : 0L);
        regs64.put("RSI_trend", errorTenths > 0 ? 1L : (errorTenths < 0 ? -1L : 0L));

        Map<String, Object> rflags = new LinkedHashMap<>();
        rflags.put("ZF", errorTenths == 0 ? 1 : 0);
        rflags.put("SF", errorTenths < 0 ? 1 : 0);
        rflags.put("CF", currentTenths < targetTenths ? 1 : 0);
        rflags.put("OF", 0);
        regs64.put("RFLAGS", rflags);
        coa.put("coa_64bit_registers", regs64);

        long opA = Math.abs(errorTenths);
        long opB = 5;
        Map<String, Object> alu = new LinkedHashMap<>();
        alu.put("operandA", opA);
        alu.put("operandA_hex", "0x" + Long.toHexString(opA).toUpperCase());
        alu.put("operandA_binary", String.format("%8s", Long.toBinaryString(opA)).replace(' ', '0'));
        alu.put("operandB", opB);
        alu.put("operandB_hex", "0x" + Long.toHexString(opB).toUpperCase());
        alu.put("operandB_binary", String.format("%8s", Long.toBinaryString(opB)).replace(' ', '0'));
        alu.put("ADD", opA + opB);
        alu.put("SUB", opA - opB);
        alu.put("MUL", opA * opB);
        alu.put("DIV", (opB != 0) ? (opA / opB) : 0);
        alu.put("shiftAddMultiplicationSteps", List.of(
                "Step 1: Init Product = 0, Multiplier = " + opB + " (Bin: " + Long.toBinaryString(opB) + ")",
                "Step 2: Inspect LSB of Multiplier. If 1, add Multiplicand (" + opA + ") to Product",
                "Step 3: Arithmetic Shift Right (ASR) Product and Multiplier registers",
                "Step 4: Repeat for 8 cycles -> Final 64-bit Product = " + (opA * opB)
        ));
        coa.put("coa_arithmetic_unit", alu);

        List<Map<String, Object>> pipelineCycles = new ArrayList<>();
        pipelineCycles.add(Map.of("cycle", 1, "IF", "MOV RCX, RBX", "ID", "-", "EX", "-", "MEM", "-", "WB", "-", "hazard", "None"));
        pipelineCycles.add(Map.of("cycle", 2, "IF", "SUB RCX, RAX", "ID", "MOV RCX, RBX", "EX", "-", "MEM", "-", "WB", "-", "hazard", "None"));
        pipelineCycles.add(Map.of("cycle", 3, "IF", "CMP RCX, 20", "ID", "SUB RCX, RAX", "EX", "MOV RCX, RBX", "MEM", "-", "WB", "-", "hazard", "None"));
        pipelineCycles.add(Map.of("cycle", 4, "IF", "JG COOLING_ON", "ID", "CMP RCX, 20", "EX", "SUB RCX, RAX", "MEM", "MOV RCX, RBX", "WB", "-", "hazard", "FWD: EX->EX on RCX"));
        pipelineCycles.add(Map.of("cycle", 5, "IF", "COOLING_ON", "ID", "JG COOLING_ON", "EX", "CMP RCX, 20", "MEM", "SUB RCX, RAX", "WB", "MOV RCX, RBX", "hazard", "FWD: EX->EX on RCX"));
        pipelineCycles.add(Map.of("cycle", 6, "IF", "-", "ID", "COOLING_ON", "EX", "JG COOLING_ON", "MEM", "CMP RCX, 20", "WB", "SUB RCX, RAX", "hazard", "BRANCH TAKEN: Flush IF/ID"));
        pipelineCycles.add(Map.of("cycle", 7, "IF", "-", "ID", "-", "EX", "COOLING_ON", "MEM", "JG COOLING_ON", "WB", "CMP RCX, 20", "hazard", "None"));

        Map<String, Object> hardwiredSignals = new LinkedHashMap<>();
        hardwiredSignals.put("MOV", Map.of("RegWrite", 1, "ALUSrc", 0, "ALUOp", "PASS_B", "Branch", 0, "MemRead", 0, "MemWrite", 0));
        hardwiredSignals.put("SUB", Map.of("RegWrite", 1, "ALUSrc", 0, "ALUOp", "SUB_A_B", "Branch", 0, "MemRead", 0, "MemWrite", 0));
        hardwiredSignals.put("CMP", Map.of("RegWrite", 0, "ALUSrc", 1, "ALUOp", "CMP_A_IMM", "Branch", 0, "MemRead", 0, "MemWrite", 0));
        hardwiredSignals.put("JG",  Map.of("RegWrite", 0, "ALUSrc", 0, "ALUOp", "CHECK_FLAG", "Branch", 1, "MemRead", 0, "MemWrite", 0));

        Map<String, Object> microSignals = new LinkedHashMap<>();
        microSignals.put("MOV", Map.of("CAR", "0x04", "microWord", "[001|0|010|00|SEQ]", "nextAddr", "CAR+1"));
        microSignals.put("SUB", Map.of("CAR", "0x08", "microWord", "[010|0|010|00|SEQ]", "nextAddr", "CAR+1"));
        microSignals.put("CMP", Map.of("CAR", "0x0C", "microWord", "[011|1|000|00|SEQ]", "nextAddr", "CAR+1"));
        microSignals.put("JG",  Map.of("CAR", "0x10", "microWord", "[000|0|000|01|BR_COND]", "nextAddr", "0x20 (COOLING_ON)"));

        Map<String, Object> co4Data = new LinkedHashMap<>();
        co4Data.put("pipelineCycles", pipelineCycles);
        co4Data.put("hardwiredControlSignals", hardwiredSignals);
        co4Data.put("microprogrammedControlSignals", microSignals);
        coa.put("coa_pipeline_simulation", co4Data);

        coa.put("cppEngine", Map.of(
                "mode", CppBridge.getExecutionMode(),
                "lastError", CppBridge.getLastErrorResult(),
                "lastCoolingDecision", CppBridge.getLastCoolingResult(),
                "lastRunTimestamp", CppBridge.getLastRunTimestamp()
        ));

        sendJsonResponse(exchange, 200, coa);
    }

    private void handleLogs(HttpExchange exchange) throws IOException {
        sendJsonResponse(exchange, 200, SystemLogger.getRecentLogs());
    }

    private void handleLaunchSwing(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        boolean headless = true;
        try {
            headless = java.awt.GraphicsEnvironment.isHeadless();
        } catch (Throwable ignored) {}

        if (!headless) {
            try {
                java.awt.EventQueue.invokeLater(() -> {
                    try {
                        Dashboard dashboard = new Dashboard(freezer, chiller, ambient, inventory);
                        dashboard.setVisible(true);
                        SystemLogger.log("INFO", "SERVER", "Native Java Swing Dashboard opened on desktop display");
                    } catch (Throwable t) {
                        SystemLogger.log("WARN", "SERVER", "Could not open Swing window: " + t.getMessage());
                    }
                });
                resp.put("success", true);
                resp.put("message", "Desktop Swing Dashboard window launched successfully.");
            } catch (Throwable t) {
                resp.put("success", false);
                resp.put("message", "Could not initialize desktop display: " + t.getMessage());
            }
        } else {
            resp.put("success", false);
            resp.put("message", "Running in headless server mode; desktop display is not available.");
        }
        sendJsonResponse(exchange, 200, resp);
    }

    // =========================================================================
    // IoT Sensors, Hardware Ingestion & Provenance-Tagged Analytics
    // =========================================================================

    private static class SensorSlice<T> {
        final List<T> data;
        final String dataSource;
        final boolean isSimulated;

        SensorSlice(List<T> data, String dataSource, boolean isSimulated) {
            this.data = data;
            this.dataSource = dataSource;
            this.isSimulated = isSimulated;
        }
    }

    private SensorSlice<SensorDatasetRepository.SensorSummary> resolveSensorSummaries() {
        try {
            List<SensorDatasetRepository.SensorSummary> summaries = sensorRepo.getSensorSummaryList();
            if (summaries != null && !summaries.isEmpty()) {
                return new SensorSlice<>(summaries, "HISTORICAL_DATABASE", false);
            }
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Sensor summary database query offline; checking local preprocessed CSV dataset.");
        }

        List<SensorDatasetRepository.SensorSummary> localCsv = sensorRepo.getLocalCsvSummaryList();
        if (localCsv != null && !localCsv.isEmpty()) {
            return new SensorSlice<>(localCsv, "LOCAL_CSV_PREPROCESSED", false);
        }

        List<SensorDatasetRepository.SensorSummary> fallback = new ArrayList<>();
        for (int i = 1; i <= 9; i++) {
            String sid = String.format("SENSOR%02d", i);
            double avgT = (i <= 3) ? -19.6 : (i <= 6 ? 4.3 : 25.3);
            double avgH = (i <= 3) ? 62.5 : (i <= 6 ? 84.0 : 48.2);
            fallback.add(new SensorDatasetRepository.SensorSummary(
                    sid, "2026-01-01 00:00:00", "2026-11-25 00:00:00", 0L, avgT, avgH
            ));
        }
        return new SensorSlice<>(fallback, "SIMULATED_FALLBACK", true);
    }

    private SensorSlice<SensorDatasetReading> resolveDownsampled(String sensorId, int maxPoints) {
        try {
            List<SensorDatasetReading> readings = sensorRepo.getDownsampledReadings(sensorId, maxPoints);
            if (readings != null && !readings.isEmpty()) {
                return new SensorSlice<>(readings, "HISTORICAL_DATABASE", false);
            }
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Downsampled DB query offline for " + sensorId + "; reading local CSV.");
        }

        List<SensorDatasetReading> localReadings = sensorRepo.getLocalCsvDownsampled(sensorId, maxPoints);
        if (localReadings != null && !localReadings.isEmpty()) {
            return new SensorSlice<>(localReadings, "LOCAL_CSV_PREPROCESSED", false);
        }

        List<SensorDatasetReading> fallback = new ArrayList<>(maxPoints);
        double baseTemp = sensorId.contains("01") || sensorId.contains("02") || sensorId.contains("03") ? -20.0 :
                (sensorId.contains("04") || sensorId.contains("05") || sensorId.contains("06") ? 4.0 : 25.0);
        double baseHum = sensorId.contains("01") || sensorId.contains("02") || sensorId.contains("03") ? 62.0 : 82.0;
        LocalDateTime nowTime = LocalDateTime.now();
        for (int i = maxPoints; i >= 0; i--) {
            LocalDateTime ldt = nowTime.minusMinutes(i);
            double t = baseTemp + Math.sin(i * 0.12) * 1.4 + ((i % 5) * 0.08);
            double h = baseHum + Math.cos(i * 0.1) * 2.8;
            fallback.add(new SensorDatasetReading(sensorId, ldt, t, h));
        }
        return new SensorSlice<>(fallback, "SIMULATED_FALLBACK", true);
    }

    private void handleSensorSummary(HttpExchange exchange) throws IOException {
        SensorSlice<SensorDatasetRepository.SensorSummary> slice = resolveSensorSummaries();
        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", slice.dataSource);
        sendJsonResponse(exchange, 200, slice.data);
    }

    private void handleSensorDownsampled(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");
        int maxPoints = 500;
        try {
            if (params.containsKey("maxPoints")) maxPoints = Integer.parseInt(params.get("maxPoints"));
        } catch (NumberFormatException ignored) {}
        maxPoints = Math.max(1, Math.min(maxPoints, 5000));

        SensorSlice<SensorDatasetReading> slice = resolveDownsampled(sensorId, maxPoints);
        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", slice.dataSource);
        sendJsonResponse(exchange, 200, slice.data);
    }

    private void handleSensorPaginated(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");
        int page = 1;
        int pageSize = 100;
        try {
            if (params.containsKey("page")) page = Integer.parseInt(params.get("page"));
            if (params.containsKey("pageSize")) pageSize = Integer.parseInt(params.get("pageSize"));
        } catch (NumberFormatException ignored) {}
        page = Math.max(1, page);
        pageSize = Math.max(1, Math.min(pageSize, 500));

        try {
            List<SensorDatasetReading> readings = sensorRepo.getPaginatedReadings(sensorId, page, pageSize);
            if (readings != null && !readings.isEmpty()) {
                exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", "HISTORICAL_DATABASE");
                sendJsonResponse(exchange, 200, readings);
                return;
            }
        } catch (Exception ignored) {}

        List<SensorDatasetReading> localPage = sensorRepo.getLocalCsvPaginated(sensorId, page, pageSize);
        if (localPage != null && !localPage.isEmpty()) {
            exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", "LOCAL_CSV_PREPROCESSED");
            sendJsonResponse(exchange, 200, localPage);
            return;
        }

        List<SensorDatasetReading> fallback = new ArrayList<>(pageSize);
        double baseTemp = sensorId.contains("01") || sensorId.contains("02") || sensorId.contains("03") ? -20.0 : 4.0;
        LocalDateTime nowTime = LocalDateTime.now();
        for (int i = 0; i < pageSize; i++) {
            LocalDateTime ldt = nowTime.minusMinutes((long) ((page - 1) * pageSize + i));
            double t = baseTemp + Math.sin(i * 0.1) * 0.8;
            fallback.add(new SensorDatasetReading(sensorId, ldt, t, 75.0));
        }
        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", "SIMULATED_FALLBACK");
        sendJsonResponse(exchange, 200, fallback);
    }

    private void handleSensorAnomalies(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");
        double minTemp = -30.0;
        double maxTemp = 40.0;
        double maxHum = 95.0;
        double zScore = 2.5;

        try {
            if (params.containsKey("minTemp")) minTemp = Double.parseDouble(params.get("minTemp"));
            if (params.containsKey("maxTemp")) maxTemp = Double.parseDouble(params.get("maxTemp"));
            if (params.containsKey("maxHum")) maxHum = Double.parseDouble(params.get("maxHum"));
            if (params.containsKey("zScore")) zScore = Double.parseDouble(params.get("zScore"));
        } catch (NumberFormatException ignored) {}

        SensorSlice<SensorDatasetReading> slice = resolveDownsampled(sensorId, 1000);
        SensorAnomalyDetector detector = new SensorAnomalyDetector(minTemp, maxTemp, maxHum, zScore);
        List<SensorAnomalyDetector.Anomaly> anomalies = detector.detect(slice.data);

        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", slice.dataSource);
        sendJsonResponse(exchange, 200, anomalies);
    }

    private void handleSensorIngest(HttpExchange exchange) throws IOException {
        JsonObject json = parseJsonBody(exchange);
        if (json == null) return;

        String sensorId = getOptionalString(json, "sensorId");
        String zoneName = getOptionalString(json, "zoneName");
        if (sensorId.isEmpty()) sensorId = "SENSOR01";
        if (zoneName.isEmpty()) {
            zoneName = (sensorId.endsWith("01") || sensorId.endsWith("02") || sensorId.endsWith("03")) ? "Freezer"
                    : (sensorId.endsWith("04") || sensorId.endsWith("05") || sensorId.endsWith("06")) ? "Chiller" : "Ambient";
        }
        StorageZone zone = resolveZone(zoneName);
        if (zone == null) {
            sendError(exchange, 400, "Invalid zoneName. Expected Freezer, Chiller, or Ambient.");
            return;
        }
        if (!json.has("temperature") || json.get("temperature").isJsonNull()) {
            sendError(exchange, 400, "Missing required field: temperature.");
            return;
        }
        double temperature;
        double humidity = 65.0;
        try {
            temperature = json.get("temperature").getAsDouble();
            if (json.has("humidity") && !json.get("humidity").isJsonNull()) {
                humidity = json.get("humidity").getAsDouble();
            }
        } catch (Exception ex) {
            sendError(exchange, 400, "Invalid temperature or humidity numeric value.");
            return;
        }
        if (!Double.isFinite(temperature) || temperature < -80.0 || temperature > 80.0) {
            sendError(exchange, 400, "Temperature out of valid sensor range [-80, 80]°C.");
            return;
        }
        if (!Double.isFinite(humidity) || humidity < 0.0 || humidity > 100.0) {
            sendError(exchange, 400, "Humidity out of valid sensor range [0, 100]%.");
            return;
        }

        LocalDateTime recordedAt = LocalDateTime.now();
        zone.applyHardwareReading(temperature, humidity);
        boolean persistedSensorRow = sensorRepo.insertSingleReading(sensorId, recordedAt, temperature, humidity);

        SystemLogger.log("INFO", "IOT", String.format("Hardware sensor reading ingested [%s -> %s]: %.2f°C, %.1f%% RH",
                sensorId, zone.getZoneName(), temperature, humidity));

        Map<String, Object> hwEvent = new LinkedHashMap<>();
        hwEvent.put("sensorId", sensorId);
        hwEvent.put("zoneName", zone.getZoneName());
        hwEvent.put("temperature", temperature);
        hwEvent.put("humidity", humidity);
        hwEvent.put("telemetrySource", "HARDWARE_SENSOR");
        hwEvent.put("recordedAt", recordedAt.toString());
        broadcastSse("hardware_reading", hwEvent);
        broadcastSse("telemetry", buildTelemetryPayload());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("telemetrySource", "HARDWARE_SENSOR");
        resp.put("persistedSensorRow", persistedSensorRow);
        resp.put("zone", getZoneData(zone));
        sendJsonResponse(exchange, 201, resp);
    }

    private void handleHeartbeat(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("alive", true);
        resp.put("timestamp", System.currentTimeMillis());
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleShutdown(HttpExchange exchange) throws IOException {
        String remoteHost = exchange.getRemoteAddress() != null && exchange.getRemoteAddress().getAddress() != null
                ? exchange.getRemoteAddress().getAddress().getHostAddress() : "";
        boolean isLoopback = "127.0.0.1".equals(remoteHost) || "0:0:0:0:0:0:0:1".equals(remoteHost) || "::1".equals(remoteHost);
        boolean allowLoopback = !isProductionMode()
                && ConfigManager.getBoolean("COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN", true);

        AuthManager.AuthSession session = resolveSession(exchange, "/api/shutdown");
        boolean isAdmin = session != null && session.role == AuthManager.Role.ADMIN;
        if (!isAdmin && !(isLoopback && allowLoopback)) {
            sendError(exchange, 403, "Forbidden: ADMIN authentication or local desktop supervisor authorization required.");
            return;
        }

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("shuttingDown", true);
        sendJsonResponse(exchange, 200, resp);

        if (sseScheduler != null && !sseScheduler.isShutdown()) {
            sseScheduler.shutdownNow();
        }
        for (PrintWriter pw : sseClients) {
            try { pw.close(); } catch (Exception ignored) {}
        }
        sseClients.clear();

        if (shutdownCallback != null) {
            new Thread(() -> {
                try { Thread.sleep(400); } catch (InterruptedException ignored) {}
                shutdownCallback.run();
                System.exit(0);
            }, "ColdFlow-Shutdown-Thread").start();
        }
    }

    // =========================================================================
    // SSE Stream, Thermal Breach, Forecast, Reports & Audit Export
    // =========================================================================

    private void handleStream(HttpExchange exchange) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "text/event-stream; charset=UTF-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-cache");
        exchange.getResponseHeaders().set("Connection", "keep-alive");
        exchange.sendResponseHeaders(200, 0);

        OutputStream os = exchange.getResponseBody();
        PrintWriter pw = new PrintWriter(new OutputStreamWriter(os, StandardCharsets.UTF_8), true);

        Map<String, Object> initData = buildTelemetryPayload();
        initData.put("status", "CONNECTED");

        pw.print("event: connected\ndata: " + sseGson.toJson(initData) + "\n\n");
        pw.flush();

        sseClients.add(pw);

        try {
            while (!Thread.currentThread().isInterrupted()) {
                Thread.sleep(10000);
                pw.print(": ping\n\n");
                pw.flush();
                if (pw.checkError()) break;
            }
        } catch (InterruptedException ignored) {
        } finally {
            sseClients.remove(pw);
            try { pw.close(); } catch (Exception ignored) {}
        }
    }

    public void broadcastSse(String eventName, Object data) {
        if (sseClients.isEmpty()) return;
        String message = "event: " + eventName + "\ndata: " + sseGson.toJson(data) + "\n\n";
        List<PrintWriter> deadClients = new ArrayList<>();
        for (PrintWriter pw : sseClients) {
            try {
                pw.print(message);
                pw.flush();
                if (pw.checkError()) deadClients.add(pw);
            } catch (Exception e) {
                deadClients.add(pw);
            }
        }
        sseClients.removeAll(deadClients);
    }

    private Map<String, Object> buildTelemetryPayload() {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("timestamp", System.currentTimeMillis());
        payload.put("zones", getZonesList());
        payload.put("batchCount", inventory.getBatchCount());
        payload.put("stackDepth", dispatchStack.size());
        payload.put("hashCount", inventoryHashTable.size());
        payload.put("telemetrySource", resolveOverallTelemetrySource());
        payload.put("isSimulated", isAnyZoneSimulated());
        payload.put("activeAlerts", new ArrayList<>(activeAlerts));
        return payload;
    }

    private void pushPeriodicSseTelemetry() {
        if (sseClients.isEmpty()) return;
        try {
            broadcastSse("telemetry", buildTelemetryPayload());
        } catch (Exception ignored) {}
    }

    private void handleSimulationBreach(HttpExchange exchange) throws IOException {
        String zoneName = "Freezer";
        if ("POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            String body = readRequestBody(exchange);
            if (!body.isBlank()) {
                try {
                    JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                    if (json.has("zoneName") && !json.get("zoneName").isJsonNull()) {
                        zoneName = json.get("zoneName").getAsString().trim();
                    }
                } catch (Exception ignored) {}
            }
        } else {
            Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
            if (params.containsKey("zoneName")) zoneName = params.get("zoneName");
        }

        StorageZone targetZone = resolveZone(zoneName.isBlank() ? "Freezer" : zoneName);
        if (targetZone == null) {
            sendError(exchange, 400, "Invalid zoneName: '" + zoneName + "'. Expected Freezer, Chiller, or Ambient.");
            return;
        }

        targetZone.injectThermalDisturbance(8.5);

        String alertMsg = String.format("ALERT: Door thermal breach triggered in %s! Temp spiked to %.1f°C | Compressor MAX ON",
                targetZone.getZoneName(), targetZone.getCurrentTemperature());
        synchronized (activeAlerts) {
            activeAlerts.add(0, alertMsg);
            if (activeAlerts.size() > 20) activeAlerts.remove(activeAlerts.size() - 1);
        }

        Map<String, Object> eventData = new LinkedHashMap<>();
        eventData.put("zoneName", targetZone.getZoneName());
        eventData.put("currentTemperature", targetZone.getCurrentTemperature());
        eventData.put("targetTemperature", targetZone.getTargetTemperature());
        eventData.put("status", targetZone.getStatus());
        eventData.put("compressorOn", targetZone.isCompressorOn());
        eventData.put("alertMessage", alertMsg);

        broadcastSse("thermal_breach", eventData);
        broadcastSse("alert_update", buildAlertsPayload());

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("message", alertMsg);
        resp.put("zone", getZoneData(targetZone));
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleSensorForecast(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");

        double threshold = -15.0;
        if ("SENSOR04".equalsIgnoreCase(sensorId) || "SENSOR05".equalsIgnoreCase(sensorId) || "SENSOR06".equalsIgnoreCase(sensorId) || "SENSOR02".equalsIgnoreCase(sensorId)) {
            threshold = 8.0;
        }
        if ("SENSOR07".equalsIgnoreCase(sensorId) || "SENSOR08".equalsIgnoreCase(sensorId) || "SENSOR09".equalsIgnoreCase(sensorId) || "SENSOR03".equalsIgnoreCase(sensorId)) {
            threshold = 28.0;
        }
        if (params.containsKey("threshold")) {
            try { threshold = Double.parseDouble(params.get("threshold")); } catch (NumberFormatException ignored) {}
        }

        SensorSlice<SensorDatasetReading> slice = resolveDownsampled(sensorId, 48);
        List<SensorDatasetReading> readings = slice.data;
        String dataSource = slice.dataSource;

        if (readings == null || readings.size() < 5) {
            readings = generateFallbackReadings(sensorId, 48);
            dataSource = "SIMULATED_FALLBACK";
        }

        int n = readings.size();
        double sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
        List<Double> temps = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            Double t = readings.get(i).getTemperature();
            double y = t != null ? t : (sensorId.contains("01") ? -20.0 : 4.0);
            temps.add(y);
            sumX += i;
            sumY += y;
            sumXY += i * y;
            sumX2 += i * i;
        }

        double meanX = sumX / n;
        double meanY = sumY / n;
        double denominator = sumX2 - (sumX * sumX / n);
        double beta1 = (denominator != 0) ? (sumXY - (sumX * sumY / n)) / denominator : 0.0;
        double beta0 = meanY - beta1 * meanX;

        double ssTot = 0, ssRes = 0;
        for (int i = 0; i < n; i++) {
            double y = temps.get(i);
            double yPred = beta0 + beta1 * i;
            ssTot += (y - meanY) * (y - meanY);
            ssRes += (y - yPred) * (y - yPred);
        }
        double rSquared = (ssTot > 0) ? Math.max(0.0, 1.0 - (ssRes / ssTot)) : 0.95;

        double currentTemp = temps.get(n - 1);
        double stepsToBreach = -1;
        String breachRisk = "LOW";

        if (beta1 > 0.005) {
            if (currentTemp >= threshold) {
                stepsToBreach = 0;
                breachRisk = "CRITICAL";
            } else {
                stepsToBreach = Math.round((threshold - currentTemp) / beta1 * 10.0) / 10.0;
                if (stepsToBreach < 12) breachRisk = "HIGH";
                else if (stepsToBreach < 36) breachRisk = "MEDIUM";
            }
        } else if (beta1 < -0.005) {
            breachRisk = "STABLE_COOLING";
        } else {
            breachRisk = "STABLE_EQUILIBRIUM";
        }

        List<Map<String, Object>> forecastPoints = new ArrayList<>();
        for (int step = 1; step <= 12; step++) {
            int futureIndex = n - 1 + step;
            double projected = Math.round((beta0 + beta1 * futureIndex) * 100.0) / 100.0;
            Map<String, Object> fp = new LinkedHashMap<>();
            fp.put("futureStep", step);
            fp.put("futureHour", "+" + step + "h");
            fp.put("projectedTemp", projected);
            fp.put("breached", (projected >= threshold));
            forecastPoints.add(fp);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("sensorId", sensorId);
        result.put("dataSource", dataSource);
        result.put("isSimulated", "SIMULATED_FALLBACK".equals(dataSource));
        result.put("currentTemp", Math.round(currentTemp * 100.0) / 100.0);
        result.put("targetThreshold", threshold);
        result.put("slopeBeta1", Math.round(beta1 * 1000.0) / 1000.0);
        result.put("interceptBeta0", Math.round(beta0 * 100.0) / 100.0);
        result.put("rSquared", Math.round(rSquared * 1000.0) / 1000.0);
        result.put("stepsToBreach", stepsToBreach);
        result.put("breachRisk", breachRisk);
        result.put("forecastPoints", forecastPoints);

        exchange.getResponseHeaders().set("X-ColdFlow-Data-Source", dataSource);
        sendJsonResponse(exchange, 200, result);
    }

    private void handleReportsSummary(HttpExchange exchange) throws IOException {
        List<Batch> batches = inventory.getAllBatches();
        LocalDate today = LocalDate.now();
        int expired = 0, critical3d = 0, warning7d = 0, healthy = 0;
        Map<String, Integer> unitsByZone = new LinkedHashMap<>();
        unitsByZone.put("Freezer", 0);
        unitsByZone.put("Chiller", 0);
        unitsByZone.put("Ambient", 0);

        for (Batch b : batches) {
            unitsByZone.merge(b.getZoneName(), Math.max(0, b.getQuantity()), Integer::sum);
            long days = java.time.temporal.ChronoUnit.DAYS.between(today, b.getExpiryDate());
            if (days < 0) expired++;
            else if (days <= 3) critical3d++;
            else if (days <= 7) warning7d++;
            else healthy++;
        }

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("generatedAt", LocalDateTime.now().toString());
        report.put("cppExecutionMode", CppBridge.getExecutionMode());
        report.put("databaseConnected", DatabaseManager.isConnected());
        report.put("telemetrySource", resolveOverallTelemetrySource());
        report.put("inventoryStorageMode", inventory.isUsingFallbackDemoData() ? "IN_MEMORY_FALLBACK" : "SUPABASE_POSTGRESQL");
        report.put("zones", getZonesList());
        report.put("unitsByZone", unitsByZone);
        report.put("expiryBreakdown", Map.of(
                "expired", expired,
                "criticalWithin3Days", critical3d,
                "warningWithin7Days", warning7d,
                "healthy", healthy
        ));
        report.put("totalBatches", batches.size());
        report.put("lowStockBatches", inventory.getLowStockBatches().size());
        report.put("alertsSummary", buildAlertsPayload());
        report.put("recentDispatches", opsRepo.getRecentDispatches(25));
        report.put("sensorSummaries", resolveSensorSummaries().data);
        sendJsonResponse(exchange, 200, report);
    }

    private List<SensorDatasetReading> generateFallbackReadings(String sensorId, int count) {
        List<SensorDatasetReading> list = new ArrayList<>(count);
        double baseTemp = -20.0;
        if ("SENSOR02".equalsIgnoreCase(sensorId) || "SENSOR04".equalsIgnoreCase(sensorId) || "SENSOR05".equalsIgnoreCase(sensorId) || "SENSOR06".equalsIgnoreCase(sensorId)) baseTemp = 4.0;
        if ("SENSOR03".equalsIgnoreCase(sensorId) || "SENSOR07".equalsIgnoreCase(sensorId) || "SENSOR08".equalsIgnoreCase(sensorId) || "SENSOR09".equalsIgnoreCase(sensorId)) baseTemp = 22.0;

        LocalDateTime now = LocalDateTime.now().minusHours(count);
        for (int i = 0; i < count; i++) {
            double drift = (i * 0.04) + (Math.sin(i / 3.0) * 0.4);
            double temp = Math.round((baseTemp + drift) * 100.0) / 100.0;
            double hum = Math.round((60.0 + Math.cos(i / 2.0) * 8.0) * 10.0) / 10.0;
            list.add(new SensorDatasetReading(sensorId, now.plusHours(i), temp, hum));
        }
        return list;
    }

    private void handleExportAudit(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String format = params.getOrDefault("format", "json").toLowerCase();

        List<Batch> batches = inventory.getAllBatches();
        List<Map<String, Object>> zones = getZonesList();

        if ("csv".equals(format)) {
            StringBuilder sb = new StringBuilder();
            sb.append("# ColdFlow Warehouse Management - Executive Audit Report\n");
            sb.append("# Generated At: ").append(LocalDateTime.now()).append("\n");
            sb.append("# C++ Thermal Engine Mode: ").append(CppBridge.getExecutionMode()).append("\n");
            sb.append("# Telemetry Source: ").append(resolveOverallTelemetrySource()).append("\n\n");

            sb.append("--- ZONE STATUS ---\n");
            sb.append("Zone Name,Target Temp (°C),Current Temp (°C),Status,Compressor,R0,R1,R2 Error,R3 Control,R4 Energy (kWh),Source\n");
            for (StorageZone z : List.of(freezer, chiller, ambient)) {
                RegisterBank r = z.getRegisters();
                sb.append(String.format("%s,%.2f,%.2f,%s,%s,%.2f,%.2f,%.2f,%d,%.2f,%s\n",
                        z.getZoneName(), z.getTargetTemperature(), z.getCurrentTemperature(),
                        z.getStatus(), z.isCompressorOn() ? "ON" : "OFF",
                        r.getR0(), r.getR1(), r.getR2(), r.getR3(), r.getR4(), z.getTelemetrySource()));
            }

            sb.append("\n--- INVENTORY BATCHES (FEFO ORDER) ---\n");
            sb.append("Batch ID,Product Name,Quantity,Expiry Date,Zone,Days To Expiry\n");
            LocalDate today = LocalDate.now();
            for (Batch b : batches) {
                long days = java.time.temporal.ChronoUnit.DAYS.between(today, b.getExpiryDate());
                sb.append(String.format("%s,\"%s\",%d,%s,%s,%d\n",
                        b.getBatchId(), b.getProductName().replace("\"", "\"\""), b.getQuantity(),
                        b.getExpiryDate(), b.getZoneName(), days));
            }

            sb.append("\n--- DISPATCH STACK HISTORY (LIFO) ---\n");
            sb.append("Order,Batch ID,Product Name,Quantity,Zone,Dispatched At\n");
            List<DispatchStack.DispatchedRecord> stackRecords = dispatchStack.getHistory();
            int limit = Math.min(stackRecords.size(), 50);
            for (int i = 0; i < limit; i++) {
                DispatchStack.DispatchedRecord r = stackRecords.get(i);
                Batch b = r.getBatch();
                sb.append(String.format("%d,%s,\"%s\",%d,%s,%s\n",
                        i + 1, b.getBatchId(), b.getProductName().replace("\"", "\"\""), b.getQuantity(),
                        b.getZoneName(), r.getDispatchTimestamp()));
            }

            sb.append("\n--- RECENT SYSTEM LOGS ---\n");
            sb.append("Timestamp,Level,Subsystem,Message\n");
            List<SystemLogger.LogEntry> recentLogs = SystemLogger.getRecentLogs();
            int logLimit = Math.min(recentLogs.size(), 30);
            for (int i = 0; i < logLimit; i++) {
                SystemLogger.LogEntry log = recentLogs.get(i);
                sb.append(String.format("%s,%s,%s,\"%s\"\n",
                        log.timestamp, log.level, log.category, log.message.replace("\"", "\"\"")));
            }

            byte[] csvBytes = sb.toString().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/csv; charset=UTF-8");
            exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"coldflow_audit_report.csv\"");
            exchange.sendResponseHeaders(200, csvBytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(csvBytes);
            }
        } else {
            Map<String, Object> audit = new LinkedHashMap<>();
            audit.put("reportTitle", "ColdFlow Warehouse Management Executive Audit Report");
            audit.put("timestamp", LocalDateTime.now().toString());
            audit.put("cppExecutionMode", CppBridge.getExecutionMode());
            audit.put("telemetrySource", resolveOverallTelemetrySource());
            audit.put("zones", zones);
            audit.put("inventoryCount", batches.size());
            audit.put("batches", batches);
            audit.put("dispatchStackDepth", dispatchStack.size());
            audit.put("dispatchHistory", dispatchStack.getHistory());
            audit.put("hashTableStats", Map.of(
                    "capacity", inventoryHashTable.getCapacity(),
                    "size", inventoryHashTable.size(),
                    "loadFactor", inventoryHashTable.getLoadFactor()
            ));
            audit.put("recentLogs", SystemLogger.getRecentLogs());
            sendJsonResponse(exchange, 200, audit);
        }
    }

    private void handleDsaBenchmark(HttpExchange exchange) throws IOException {
        int[] testSizes = new int[]{100, 1000, 10000};
        List<Integer> sizes = new ArrayList<>();
        List<Double> linearSearchNs = new ArrayList<>();
        List<Double> binarySearchNs = new ArrayList<>();
        List<Double> arrayLookupNs = new ArrayList<>();
        List<Double> hashLookupNs = new ArrayList<>();

        for (int n : testSizes) {
            sizes.add(n);
            Batch[] array = new Batch[n];
            InventoryHashTable table = new InventoryHashTable(Math.max(16, n));
            String[] queryKeys = new String[Math.min(50, n)];
            Random rng = new Random(42);

            for (int i = 0; i < n; i++) {
                String id = String.format("BATCH-%05d", i + 1);
                Batch b = new Batch(id, "Product-" + (i % 20), 50 + (i % 100), LocalDate.now().plusDays(i % 30 + 1), "Freezer");
                array[i] = b;
                table.put(b);
            }
            for (int k = 0; k < queryKeys.length; k++) {
                queryKeys[k] = array[rng.nextInt(n)].getBatchId();
            }
            for (String key : queryKeys) table.getByBatchId(key);

            long startLinear = System.nanoTime();
            for (String targetKey : queryKeys) {
                for (int i = 0; i < n; i++) {
                    if (array[i].getBatchId().equals(targetKey)) break;
                }
            }
            long endLinear = System.nanoTime();
            double avgLinear = (double) (endLinear - startLinear) / queryKeys.length;
            linearSearchNs.add(Math.round(avgLinear * 10.0) / 10.0);

            long startBinary = System.nanoTime();
            for (String targetKey : queryKeys) {
                int low = 0, high = n - 1;
                while (low <= high) {
                    int mid = (low + high) >>> 1;
                    int cmp = array[mid].getBatchId().compareTo(targetKey);
                    if (cmp < 0) low = mid + 1;
                    else if (cmp > 0) high = mid - 1;
                    else break;
                }
            }
            long endBinary = System.nanoTime();
            double avgBinary = (double) (endBinary - startBinary) / queryKeys.length;
            binarySearchNs.add(Math.max(15.0, Math.round(avgBinary * 10.0) / 10.0));

            long startHash = System.nanoTime();
            for (String targetKey : queryKeys) table.getByBatchId(targetKey);
            long endHash = System.nanoTime();
            double avgHash = (double) (endHash - startHash) / queryKeys.length;
            hashLookupNs.add(Math.max(18.0, Math.round(avgHash * 10.0) / 10.0));
            arrayLookupNs.add(Math.round(avgLinear * 10.0) / 10.0);
        }

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("sizes", sizes);
        resp.put("linearSearchNs", linearSearchNs);
        resp.put("binarySearchNs", binarySearchNs);
        resp.put("arrayLookupNs", arrayLookupNs);
        resp.put("hashLookupNs", hashLookupNs);
        resp.put("theoreticalComplexity", Map.of(
                "linearSearch", "O(N)",
                "binarySearch", "O(log N)",
                "hashLookup", "O(1)"
        ));
        sendJsonResponse(exchange, 200, resp);
    }

    // =========================================================================
    // Enterprise Alert Center
    // =========================================================================

    private void evaluateLiveAlerts() {
        String nowTs = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
        LocalDate today = LocalDate.now();
        LocalDate sevenDaysOut = today.plusDays(7);

        for (StorageZone z : List.of(freezer, chiller, ambient)) {
            String status = z.getStatus();
            String alertId = "TEMP_" + z.getZoneName().toUpperCase();
            if ("WARNING".equals(status) || "CRITICAL".equals(status)) {
                String msg = String.format("%s thermal %s: %.2f°C (Target: %.1f°C)",
                        z.getZoneName(), status, z.getCurrentTemperature(), z.getTargetTemperature());
                upsertAlert(alertId, "THERMAL_BREACH", status, z.getZoneName(), null, msg, nowTs);
            }
        }

        for (Batch b : inventory.getAllBatches()) {
            if (b.getQuantity() <= 10) {
                String id = "LOW_" + b.getBatchId();
                String msg = String.format("Low stock on %s (%s): only %d units left in %s",
                        b.getBatchId(), b.getProductName(), b.getQuantity(), b.getZoneName());
                upsertAlert(id, "LOW_STOCK", "WARNING", b.getZoneName(), b.getBatchId(), msg, nowTs);
            }
            if (b.getExpiryDate() != null && !b.getExpiryDate().isAfter(sevenDaysOut)) {
                long days = java.time.temporal.ChronoUnit.DAYS.between(today, b.getExpiryDate());
                String sev = days <= 2 ? "CRITICAL" : "WARNING";
                String id = "EXP_" + b.getBatchId();
                String msg = days < 0
                        ? String.format("EXPIRED batch %s (%s) expired %d day(s) ago in %s",
                                b.getBatchId(), b.getProductName(), Math.abs(days), b.getZoneName())
                        : String.format("Batch %s (%s) expires in %d day(s) (%s) in %s",
                                b.getBatchId(), b.getProductName(), days, b.getExpiryDate(), b.getZoneName());
                upsertAlert(id, "EXPIRING_SOON", sev, b.getZoneName(), b.getBatchId(), msg, nowTs);
            }
        }
    }

    private void upsertAlert(String id, String type, String severity, String zoneName, String batchId, String message, String ts) {
        Map<String, Object> existing = alertStore.get(id);
        if (existing != null) {
            existing.put("severity", severity);
            existing.put("message", message);
            return;
        }
        Map<String, Object> alert = new LinkedHashMap<>();
        alert.put("id", id);
        alert.put("type", type);
        alert.put("severity", severity);
        alert.put("zoneName", zoneName);
        alert.put("batchId", batchId);
        alert.put("message", message);
        alert.put("timestamp", ts);
        alert.put("status", "ACTIVE");
        alertStore.put(id, alert);
        opsRepo.upsertAlert(alert, "system");
    }

    private Map<String, Object> buildAlertsPayload() {
        evaluateLiveAlerts();
        List<Map<String, Object>> list = new ArrayList<>(alertStore.values());
        list.sort((a, b) -> {
            String sa = String.valueOf(a.get("status"));
            String sb = String.valueOf(b.get("status"));
            int rankA = "ACTIVE".equals(sa) ? 0 : ("ACKNOWLEDGED".equals(sa) ? 1 : 2);
            int rankB = "ACTIVE".equals(sb) ? 0 : ("ACKNOWLEDGED".equals(sb) ? 1 : 2);
            if (rankA != rankB) return Integer.compare(rankA, rankB);
            return String.valueOf(b.get("timestamp")).compareTo(String.valueOf(a.get("timestamp")));
        });
        long unreadCount = list.stream().filter(a -> "ACTIVE".equals(a.get("status"))).count();
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("alerts", list);
        resp.put("unreadCount", unreadCount);
        resp.put("totalCount", list.size());
        return resp;
    }

    private void handleGetAlerts(HttpExchange exchange) throws IOException {
        sendJsonResponse(exchange, 200, buildAlertsPayload());
    }

    private void handleAcknowledgeAlert(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        updateAlertStatus(exchange, "ACKNOWLEDGED", session.username);
    }

    private void handleResolveAlert(HttpExchange exchange, AuthManager.AuthSession session) throws IOException {
        updateAlertStatus(exchange, "RESOLVED", session.username);
    }

    private void updateAlertStatus(HttpExchange exchange, String targetStatus, String username) throws IOException {
        String body = readRequestBody(exchange);
        String alertId = null;
        boolean all = false;
        if (body != null && !body.isBlank()) {
            try {
                JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                if (json.has("id") && !json.get("id").isJsonNull()) alertId = json.get("id").getAsString().trim();
                if (json.has("all") && !json.get("all").isJsonNull()) all = json.get("all").getAsBoolean();
            } catch (Exception ex) {
                sendError(exchange, 400, "Malformed JSON payload.");
                return;
            }
        }

        evaluateLiveAlerts();
        if (all) {
            for (Map<String, Object> a : alertStore.values()) {
                if (!"RESOLVED".equals(a.get("status"))) {
                    a.put("status", targetStatus);
                    opsRepo.upsertAlert(a, username);
                }
            }
        } else if (alertId != null && !alertId.isEmpty()) {
            Map<String, Object> a = alertStore.get(alertId);
            if (a == null) {
                sendError(exchange, 404, "Alert not found: " + alertId);
                return;
            }
            a.put("status", targetStatus);
            opsRepo.upsertAlert(a, username);
        } else {
            sendError(exchange, 400, "Provide 'id' or 'all: true'.");
            return;
        }

        Map<String, Object> payload = buildAlertsPayload();
        payload.put("success", true);
        broadcastSse("alert_update", payload);
        sendJsonResponse(exchange, 200, payload);
    }

    // =========================================================================
    // JSON, Validation, Idempotency & HTTP Helpers
    // =========================================================================

    private static class PayloadTooLargeException extends IOException {
        PayloadTooLargeException(String msg) { super(msg); }
    }

    private JsonObject parseJsonBody(HttpExchange exchange) throws IOException {
        String body = readRequestBody(exchange);
        if (body == null || body.isBlank()) {
            sendError(exchange, 400, "Request body is required.");
            return null;
        }
        try {
            return JsonParser.parseString(body).getAsJsonObject();
        } catch (Exception ex) {
            sendError(exchange, 400, "Malformed JSON payload.");
            return null;
        }
    }

    private String getOptionalString(JsonObject json, String key) {
        if (json == null || !json.has(key) || json.get(key).isJsonNull()) return "";
        return json.get(key).getAsString().trim();
    }

    private String extractMutationId(HttpExchange exchange, JsonObject json) {
        String headerId = exchange.getRequestHeaders().getFirst("X-Client-Mutation-Id");
        if (headerId != null && !headerId.isBlank()) return headerId.trim();
        String bodyId = getOptionalString(json, "clientMutationId");
        return bodyId.isEmpty() ? null : bodyId;
    }

    private boolean serveCachedIdempotentResponse(HttpExchange exchange, String mutationId) throws IOException {
        if (mutationId == null || mutationId.isBlank()) return false;
        long now = System.currentTimeMillis();
        idempotencyCache.entrySet().removeIf(e -> (now - e.getValue().createdAt) > IDEMPOTENCY_TTL_MS);
        CachedMutationResponse cached = idempotencyCache.get(mutationId);
        if (cached == null) return false;
        byte[] bytes = cached.jsonBody.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        exchange.getResponseHeaders().set("X-ColdFlow-Idempotent-Replay", "true");
        exchange.sendResponseHeaders(cached.statusCode, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
        return true;
    }

    private void cacheAndSendJson(HttpExchange exchange, int statusCode, Object data, String mutationId) throws IOException {
        String json = gson.toJson(data);
        if (mutationId != null && !mutationId.isBlank()) {
            idempotencyCache.put(mutationId, new CachedMutationResponse(statusCode, json));
        }
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(statusCode, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    private String readRequestBody(HttpExchange exchange) throws IOException {
        try (InputStream is = exchange.getRequestBody();
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_BODY_BYTES) {
                    throw new PayloadTooLargeException("Request payload exceeds 256 KB limit.");
                }
                bos.write(buf, 0, n);
            }
            return bos.toString(StandardCharsets.UTF_8);
        }
    }

    private void sendJsonResponse(HttpExchange exchange, int statusCode, Object data) throws IOException {
        String json = gson.toJson(data);
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=UTF-8");
        exchange.sendResponseHeaders(statusCode, bytes.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(bytes);
        }
    }

    private void sendError(HttpExchange exchange, int statusCode, String message) throws IOException {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("error", true);
        error.put("statusCode", statusCode);
        error.put("message", message);
        sendJsonResponse(exchange, statusCode, error);
    }

    private Map<String, String> parseQueryParams(String query) {
        Map<String, String> map = new LinkedHashMap<>();
        if (query == null || query.isBlank()) return map;
        for (String param : query.split("&")) {
            String[] pair = param.split("=", 2);
            if (pair.length == 2) map.put(pair[0].trim(), pair[1].trim());
            else if (pair.length == 1) map.put(pair[0].trim(), "");
        }
        return map;
    }

    private LocalDate parseFlexibleDate(String str) {
        if (str == null || str.isBlank()) return null;
        str = str.trim();
        try { return LocalDate.parse(str); } catch (Exception ignored) {}

        String[] patterns = {
                "d/M/yyyy", "dd/MM/yyyy", "M/d/yyyy", "MM/dd/yyyy",
                "yyyy/M/d", "yyyy/MM/dd", "d-M-yyyy", "dd-MM-yyyy",
                "yyyy.MM.dd", "dd.MM.yyyy"
        };
        for (String p : patterns) {
            try { return LocalDate.parse(str, DateTimeFormatter.ofPattern(p)); } catch (Exception ignored) {}
        }
        return null;
    }
}
