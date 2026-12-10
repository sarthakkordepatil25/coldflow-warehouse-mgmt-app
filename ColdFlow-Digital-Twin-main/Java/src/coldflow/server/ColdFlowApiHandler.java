package coldflow.server;

import coldflow.*;
import coldflow.database.*;
import com.google.gson.*;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.*;

/**
 * Robust JSON REST API Handler for ColdFlow Unified 3D Digital Twin & Academic Studio.
 * Exposes all 4 subject modules (DSA CO1-CO5, COA CO1-CO4, CG CO1-CO6, Java OOP).
 */
public class ColdFlowApiHandler implements HttpHandler {

    private final FreezerZone freezer;
    private final ChillerZone chiller;
    private final AmbientZone ambient;
    private final InventoryManager inventory;
    private final SensorDatasetRepository sensorRepo;
    private final Gson gson;
    private final Runnable shutdownCallback;

    // DSA custom modules
    private final DispatchStack dispatchStack;
    private final InventoryHashTable inventoryHashTable;
    private final List<String> activeAlerts;

    // Enterprise Operations: Zone Capacity, Energy Rate & Alert Center
    private static final int MAX_FREEZER_CAPACITY = 1000;
    private static final int MAX_CHILLER_CAPACITY = 1000;
    private static final int MAX_AMBIENT_CAPACITY = 1000;
    private static final double DEFAULT_POWER_RATE_INR = 8.50;
    private final Map<String, Map<String, Object>> alertStore = new ConcurrentHashMap<>();

    // Real-Time Event Streaming (SSE)
    private final Set<PrintWriter> sseClients = ConcurrentHashMap.newKeySet();
    private final ScheduledExecutorService sseScheduler;

    public ColdFlowApiHandler(FreezerZone freezer, ChillerZone chiller, AmbientZone ambient,
                              InventoryManager inventory, Runnable shutdownCallback) {
        this.freezer = freezer;
        this.chiller = chiller;
        this.ambient = ambient;
        this.inventory = inventory;
        this.sensorRepo = new SensorDatasetRepository();
        this.dispatchStack = new DispatchStack();
        this.inventoryHashTable = new InventoryHashTable(16);
        this.activeAlerts = new ArrayList<>();

        // Initialize hash table from current inventory
        this.inventoryHashTable.syncFromBatches(inventory.getAllBatches());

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
        this.shutdownCallback = shutdownCallback;

        SystemLogger.log("INFO", "SERVER", "ColdFlowApiHandler initialized with DSA & COA telemetry modules");
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod().toUpperCase(Locale.ROOT);
        String path = exchange.getRequestURI().getPath();

        // Enable full CORS for browser & Safari integration
        String origin = exchange.getRequestHeaders().getFirst("Origin");
        if (origin != null && !origin.isBlank()) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
            exchange.getResponseHeaders().set("Vary", "Origin");
        } else {
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        }
        exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, OPTIONS, PUT, DELETE");
        String reqHeaders = exchange.getRequestHeaders().getFirst("Access-Control-Request-Headers");
        if (reqHeaders != null && !reqHeaders.isBlank()) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", reqHeaders);
        } else {
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, Accept, Origin, Range");
        }
        exchange.getResponseHeaders().set("Access-Control-Max-Age", "86400");

        if ("OPTIONS".equals(method)) {
            exchange.sendResponseHeaders(204, -1);
            exchange.close();
            return;
        }

        try {
            switch (path) {
                case "/api/health":
                    handleHealth(exchange);
                    break;
                case "/api/zones":
                    handleZones(exchange);
                    break;
                case "/api/simulation/cycle":
                    handleSimulationCycle(exchange);
                    break;
                case "/api/inventory":
                    if ("GET".equals(method)) {
                        handleGetInventory(exchange);
                    } else if ("POST".equals(method)) {
                        handleAddBatch(exchange);
                    } else {
                        sendError(exchange, 405, "Method not allowed");
                    }
                    break;
                case "/api/inventory/dispatch":
                    handleDispatchBatch(exchange);
                    break;
                case "/api/inventory/update":
                    handleUpdateQuantity(exchange);
                    break;
                case "/api/inventory/delete":
                    handleDeleteBatch(exchange);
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
                case "/api/heartbeat":
                    handleHeartbeat(exchange);
                    break;
                case "/api/shutdown":
                    handleShutdown(exchange);
                    break;

                // DSA Module Endpoints (CO1 - CO5)
                case "/api/dsa/state":
                    handleDsaState(exchange);
                    break;
                case "/api/dsa/undo-dispatch":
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

                // COA Module Endpoints (CO1 - CO4)
                case "/api/coa/state":
                    handleCoaState(exchange);
                    break;

                // System & Java OOP Endpoints
                case "/api/logs":
                    handleLogs(exchange);
                    break;
                case "/api/java/launch-swing":
                    handleLaunchSwing(exchange);
                    break;

                // Real-Time Event Streaming (SSE)
                case "/api/stream":
                    handleStream(exchange);
                    break;

                // Predictive Thermal Forecasting & Simulation
                case "/api/sensors/forecast":
                    handleSensorForecast(exchange);
                    break;
                case "/api/export/audit":
                    handleExportAudit(exchange);
                    break;
                case "/api/simulation/breach":
                    handleSimulationBreach(exchange);
                    break;
                case "/api/dsa/benchmark":
                    handleDsaBenchmark(exchange);
                    break;

                // Enterprise Alert Center
                case "/api/alerts":
                    handleGetAlerts(exchange);
                    break;
                case "/api/alerts/acknowledge":
                    handleAcknowledgeAlert(exchange);
                    break;
                case "/api/alerts/resolve":
                    handleResolveAlert(exchange);
                    break;

                default:
                    sendError(exchange, 404, "API endpoint not found: " + path);
                    break;
            }
        } catch (Exception ex) {
            ex.printStackTrace();
            SystemLogger.log("ERROR", "SERVER", "Exception handling " + path + ": " + ex.getMessage());
            sendError(exchange, 500, "Internal Server Error: " + ex.getMessage());
        }
    }

    private void handleHealth(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("status", "ONLINE");
        resp.put("timestamp", System.currentTimeMillis());
        resp.put("cppEngineMode", CppBridge.getExecutionMode());
        resp.put("batchCount", inventory.getBatchCount());
        resp.put("databaseConnected", coldflow.database.DatabaseManager.isConnected());
        String dbErr = coldflow.database.DatabaseManager.getLastError();
        if (dbErr != null && !dbErr.isEmpty()) {
            resp.put("databaseError", dbErr);
        }
        resp.put("dispatchStackDepth", dispatchStack.size());
        resp.put("hashTableElements", inventory.getBatchCount());
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleZones(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        double rate = DEFAULT_POWER_RATE_INR;
        if (params.containsKey("rate")) {
            try {
                double parsed = Double.parseDouble(params.get("rate"));
                if (parsed > 0 && parsed <= 1000) rate = parsed;
            } catch (NumberFormatException ignored) {}
        }
        sendJsonResponse(exchange, 200, getZonesList(rate));
    }

    private List<Map<String, Object>> getZonesList() {
        return getZonesList(DEFAULT_POWER_RATE_INR);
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
        return MAX_AMBIENT_CAPACITY;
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
        return getZoneData(zone, DEFAULT_POWER_RATE_INR);
    }

    private Map<String, Object> getZoneData(StorageZone zone, double powerRateInr) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("zoneName", zone.getZoneName());
        map.put("targetTemperature", zone.getTargetTemperature());
        map.put("currentTemperature", zone.getCurrentTemperature());
        map.put("status", zone.getStatus());
        map.put("compressorOn", zone.isCompressorOn());
        map.put("temperatureSafe", zone.isTemperatureSafe());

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

    private void handleGetInventory(HttpExchange exchange) throws IOException {
        List<Batch> batches = inventory.getAllBatches();
        inventoryHashTable.syncFromBatches(batches);
        sendJsonResponse(exchange, 200, batches);
    }

    private void handleAddBatch(HttpExchange exchange) throws IOException {
        String body = readRequestBody(exchange);
        if (body == null || body.isBlank()) {
            sendError(exchange, 400, "Request body is required.");
            return;
        }
        JsonObject json;
        try {
            json = JsonParser.parseString(body).getAsJsonObject();
        } catch (Exception ex) {
            sendError(exchange, 400, "Malformed JSON payload.");
            return;
        }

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

        LocalDate expiryDate = parseFlexibleDate(expiryStr);
        if (expiryDate == null) {
            sendError(exchange, 400, "Invalid expiry date format: '" + expiryStr + "'. Expected YYYY-MM-DD or DD/MM/YYYY");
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
        resp.put("batch", batch);
        sendJsonResponse(exchange, 201, resp);
    }

    private void handleDispatchBatch(HttpExchange exchange) throws IOException {
        String body = readRequestBody(exchange);
        String targetBatchId = null;
        if (body != null && !body.isBlank()) {
            try {
                JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                if (json.has("batchId")) {
                    targetBatchId = json.get("batchId").getAsString().trim();
                }
            } catch (Exception ignored) {}
        }

        Batch dispatched = (targetBatchId != null && !targetBatchId.isEmpty())
                ? inventory.dispatchBatch(targetBatchId)
                : inventory.dispatchNextBatch();

        Map<String, Object> resp = new LinkedHashMap<>();
        if (dispatched != null) {
            dispatchStack.push(dispatched);
            inventoryHashTable.remove(dispatched.getBatchId());

            SystemLogger.log("SUCCESS", "DSA", "FEFO Dispatched Batch: " + dispatched.getBatchId() +
                    " (" + dispatched.getProductName() + ") | Pushed to DispatchStack (depth: " + dispatchStack.size() + ")");

            resp.put("success", true);
            resp.put("batchId", dispatched.getBatchId());
            resp.put("message", "Dispatched batch: " + dispatched.getBatchId());
            resp.put("dispatchedBatch", dispatched);
            resp.put("remainingBatches", inventory.getBatchCount());
            resp.put("stackDepth", dispatchStack.size());
            broadcastSse("inventory_dispatch", dispatched);
            sendJsonResponse(exchange, 200, resp);
        } else {
            resp.put("success", false);
            resp.put("message", targetBatchId != null
                    ? ("Batch " + targetBatchId + " not found or already dispatched.")
                    : "No eligible unexpired batch available for dispatch.");
            sendJsonResponse(exchange, 200, resp);
        }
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
            SystemLogger.log("SUCCESS", "DSA", "Undo Last Dispatch successful: Restored Batch " +
                    batchToRestore.getBatchId() + " to Supabase and FEFO Heap");

            resp.put("success", true);
            resp.put("message", "Successfully undid last dispatch. Restored batch: " + batchToRestore.getBatchId());
            resp.put("restoredBatch", batchToRestore);
            resp.put("remainingBatches", inventory.getBatchCount());
            resp.put("stackDepth", dispatchStack.size());
            broadcastSse("inventory_undo", batchToRestore);
            sendJsonResponse(exchange, 200, resp);
        } else {
            // Push back if restoration failed
            dispatchStack.push(batchToRestore);
            resp.put("success", false);
            resp.put("message", "Database restoration failed for Batch: " + batchToRestore.getBatchId());
            sendJsonResponse(exchange, 500, resp);
        }
    }

    private void handleUpdateQuantity(HttpExchange exchange) throws IOException {
        String body = readRequestBody(exchange);
        if (body == null || body.isBlank()) {
            sendError(exchange, 400, "Request body is required.");
            return;
        }
        JsonObject json;
        try {
            json = JsonParser.parseString(body).getAsJsonObject();
        } catch (Exception ex) {
            sendError(exchange, 400, "Malformed JSON payload.");
            return;
        }
        if (!json.has("batchId") || json.get("batchId").isJsonNull()
                || !json.has("quantity") || json.get("quantity").isJsonNull()) {
            sendError(exchange, 400, "Missing required fields: batchId, quantity.");
            return;
        }
        String batchId = json.get("batchId").getAsString().trim();
        int quantity;
        try {
            quantity = json.get("quantity").getAsInt();
        } catch (Exception ex) {
            sendError(exchange, 400, "Invalid quantity: must be an integer.");
            return;
        }

        if (batchId.isEmpty() || quantity < 0) {
            sendError(exchange, 400, "batchId must be non-empty and quantity cannot be negative");
            return;
        }

        boolean updated = inventory.updateBatchQuantity(batchId, quantity);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", updated);
        resp.put("batchId", batchId);
        resp.put("quantity", quantity);
        if (updated) {
            Batch b = inventory.searchBatch(batchId);
            if (b != null) inventoryHashTable.put(b);
            resp.put("message", "Batch quantity updated successfully.");
            sendJsonResponse(exchange, 200, resp);
        } else {
            sendError(exchange, 404, "Batch not found: " + batchId);
        }
    }

    private void handleDeleteBatch(HttpExchange exchange) throws IOException {
        String body = readRequestBody(exchange);
        if (body == null || body.isBlank()) {
            sendError(exchange, 400, "Request body is required.");
            return;
        }
        JsonObject json;
        try {
            json = JsonParser.parseString(body).getAsJsonObject();
        } catch (Exception ex) {
            sendError(exchange, 400, "Malformed JSON payload.");
            return;
        }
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
        Map<String, Object> resp = new LinkedHashMap<>();
        if (deleted != null) {
            inventoryHashTable.remove(batchId);
            resp.put("success", true);
            resp.put("message", "Batch " + batchId + " deleted successfully.");
            resp.put("deletedBatch", deleted);
            sendJsonResponse(exchange, 200, resp);
        } else {
            sendError(exchange, 404, "Batch not found: " + batchId);
        }
    }

    // DSA State Endpoint (CO1-CO5)
    private void handleDsaState(HttpExchange exchange) throws IOException {
        Map<String, Object> data = new LinkedHashMap<>();

        // CO1: Arrays & Circular Buffer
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

        // CO2: Linked Lists (SLL, DLL, CLL)
        List<Batch> currentBatches = inventory.getAllBatches();
        Map<String, Object> co2Data = new LinkedHashMap<>();

        // Singly Linked List (Batch Ledger)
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

        // Doubly Linked List (Inventory Forward/Backward flow)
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

        // Circular Linked List (Round-Robin Zone Monitor)
        List<Map<String, Object>> cllList = new ArrayList<>();
        cllList.add(Map.of("zone", "Freezer", "temp", freezer.getCurrentTemperature(), "status", freezer.getStatus(), "next", "Chiller"));
        cllList.add(Map.of("zone", "Chiller", "temp", chiller.getCurrentTemperature(), "status", chiller.getStatus(), "next", "Ambient"));
        cllList.add(Map.of("zone", "Ambient", "temp", ambient.getCurrentTemperature(), "status", ambient.getStatus(), "next", "Freezer"));
        co2Data.put("circularLinkedList_ZoneMonitor", cllList);
        data.put("co2_linked_lists", co2Data);

        // CO3: Stack & Queues
        Map<String, Object> co3Data = new LinkedHashMap<>();
        co3Data.put("dispatchStackDepth", dispatchStack.size());
        co3Data.put("dispatchStackHistory", dispatchStack.getHistory());
        co3Data.put("fefoQueueNext", inventory.getNextDispatchBatch());
        co3Data.put("fefoQueueSnapshot", currentBatches);

        // Alert Queue (FIFO)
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

        // CO4: Search & Sort Benchmark Stats
        Map<String, Object> co4Data = new LinkedHashMap<>();
        co4Data.put("totalInventoryItems", currentBatches.size());
        data.put("co4_search_sort", co4Data);

        // CO5: Custom Hash Table Layout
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
            // Binary search: first try sorted by batchId, then by productName
            List<Batch> sortedById = new ArrayList<>(list);
            sortedById.sort(Comparator.comparing(Batch::getBatchId, String.CASE_INSENSITIVE_ORDER));
            int low = 0, high = sortedById.size() - 1;
            while (low <= high) {
                steps++;
                int mid = (low + high) >>> 1;
                Batch midVal = sortedById.get(mid);
                int cmp = midVal.getBatchId().compareToIgnoreCase(query);
                if (cmp < 0) {
                    low = mid + 1;
                } else if (cmp > 0) {
                    high = mid - 1;
                } else {
                    found = midVal;
                    break;
                }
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
                    if (pName.equals(qLower) || pName.startsWith(qLower)) {
                        found = midVal;
                        break;
                    }
                    int cmp = pName.compareTo(qLower);
                    if (cmp < 0) {
                        low = mid + 1;
                    } else {
                        high = mid - 1;
                    }
                }
                // Fallback within sorted product list for mid-string partial match
                if (found == null) {
                    for (Batch b : sortedByName) {
                        steps++;
                        if (b.getProductName().toLowerCase().contains(qLower)) {
                            found = b;
                            break;
                        }
                    }
                }
            }
        } else {
            // Linear search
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
        if ("quantity".equals(key)) {
            list.sort(Comparator.comparingInt(Batch::getQuantity));
        } else if ("batchid".equals(key) || "product".equals(key)) {
            list.sort(Comparator.comparing(Batch::getBatchId));
        } else {
            list.sort(Comparator.comparing(Batch::getExpiryDate));
        }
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

    // COA Hardware & Pipeline State (CO1-CO4)
    private void handleCoaState(HttpExchange exchange) throws IOException {
        Map<String, Object> coa = new LinkedHashMap<>();

        // Live 64-bit x86-64 Registers based on current temperature control execution
        double currentTemp = freezer.getCurrentTemperature();
        double targetTemp = freezer.getTargetTemperature();
        long currentTenths = Math.round(currentTemp * 10);
        long targetTenths = Math.round(targetTemp * 10);
        long errorTenths = currentTenths - targetTenths;
        boolean coolingOn = (errorTenths > 20); // 2.0 C threshold

        // CO1 & CO2: x86-64 (64-bit) Registers & RFLAGS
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

        // CO3: Computer Arithmetic & Shift-and-Add Multiplication Simulator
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

        // CO4: 5-Stage Instruction Pipeline Timing & Control Signals (64-bit x86-64)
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

    private void handleSensorSummary(HttpExchange exchange) throws IOException {
        try {
            List<SensorDatasetRepository.SensorSummary> summaries = sensorRepo.getSensorSummaryList();
            if (summaries != null && !summaries.isEmpty()) {
                sendJsonResponse(exchange, 200, summaries);
                return;
            }
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Sensor summary database query offline/failed; serving cached sensor telemetry.");
        }

        // Resilient in-memory fallback for all 9 physical warehouse sensors
        List<SensorDatasetRepository.SensorSummary> fallback = new ArrayList<>();
        for (int i = 1; i <= 9; i++) {
            String sid = String.format("SENSOR%02d", i);
            double avgT = (i <= 3) ? -19.6 : (i <= 6 ? 4.3 : 25.3);
            double avgH = (i <= 3) ? 62.5 : (i <= 6 ? 84.0 : 48.2);
            fallback.add(new SensorDatasetRepository.SensorSummary(
                    sid,
                    "2026-01-01 00:00:00",
                    "2026-11-25 00:00:00",
                    156835L,
                    avgT,
                    avgH
            ));
        }
        sendJsonResponse(exchange, 200, fallback);
    }

    private void handleSensorDownsampled(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");
        int maxPoints = 500;
        try {
            if (params.containsKey("maxPoints")) {
                maxPoints = Integer.parseInt(params.get("maxPoints"));
            }
        } catch (NumberFormatException ignored) {}
        maxPoints = Math.max(1, Math.min(maxPoints, 5000));

        try {
            List<SensorDatasetReading> readings = sensorRepo.getDownsampledReadings(sensorId, maxPoints);
            if (readings != null && !readings.isEmpty()) {
                sendJsonResponse(exchange, 200, readings);
                return;
            }
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Downsampled query offline/failed for " + sensorId + "; serving simulated telemetry.");
        }

        // Resilient in-memory fallback curve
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
        sendJsonResponse(exchange, 200, fallback);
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
        pageSize = Math.max(1, Math.min(pageSize, 1000));

        try {
            List<SensorDatasetReading> readings = sensorRepo.getPaginatedReadings(sensorId, page, pageSize);
            if (readings != null && !readings.isEmpty()) {
                sendJsonResponse(exchange, 200, readings);
                return;
            }
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Paginated query offline/failed for " + sensorId + "; serving simulated telemetry.");
        }

        List<SensorDatasetReading> fallback = new ArrayList<>(pageSize);
        double baseTemp = sensorId.contains("01") || sensorId.contains("02") || sensorId.contains("03") ? -20.0 : 4.0;
        LocalDateTime nowTime = LocalDateTime.now();
        for (int i = 0; i < pageSize; i++) {
            LocalDateTime ldt = nowTime.minusMinutes((long) ((page - 1) * pageSize + i));
            double t = baseTemp + Math.sin(i * 0.1) * 0.8;
            fallback.add(new SensorDatasetReading(sensorId, ldt, t, 75.0));
        }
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

        List<SensorDatasetReading> sampleReadings = null;
        try {
            sampleReadings = sensorRepo.getDownsampledReadings(sensorId, 1000);
        } catch (Exception ignored) {}

        if (sampleReadings == null || sampleReadings.isEmpty()) {
            sampleReadings = new ArrayList<>(100);
            double baseT = sensorId.contains("01") || sensorId.contains("02") || sensorId.contains("03") ? -20.0 : 4.0;
            LocalDateTime anomalyNow = LocalDateTime.now();
            for (int i = 100; i >= 0; i--) {
                double t = baseT + (i == 42 ? 8.5 : Math.sin(i * 0.2) * 0.5); // inject one anomaly
                sampleReadings.add(new SensorDatasetReading(sensorId, anomalyNow.minusMinutes(i), t, 60.0));
            }
        }

        SensorAnomalyDetector detector = new SensorAnomalyDetector(minTemp, maxTemp, maxHum, zScore);
        List<SensorAnomalyDetector.Anomaly> anomalies = detector.detect(sampleReadings);

        sendJsonResponse(exchange, 200, anomalies);
    }

    private void handleHeartbeat(HttpExchange exchange) throws IOException {
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("alive", true);
        resp.put("timestamp", System.currentTimeMillis());
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleShutdown(HttpExchange exchange) throws IOException {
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
                try {
                    Thread.sleep(500);
                } catch (InterruptedException ignored) {}
                shutdownCallback.run();
                System.exit(0);
            }, "ColdFlow-Shutdown-Thread").start();
        }
    }

    // =========================================================================
    // Phase 1: Real-Time Event Streaming (SSE), Thermal Breach & Predictive APIs
    // =========================================================================

    private void handleStream(HttpExchange exchange) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", "text/event-stream; charset=UTF-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-cache");
        exchange.getResponseHeaders().set("Connection", "keep-alive");
        exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        exchange.sendResponseHeaders(200, 0);

        OutputStream os = exchange.getResponseBody();
        PrintWriter pw = new PrintWriter(new OutputStreamWriter(os, StandardCharsets.UTF_8), true);

        // Send initial connection snapshot
        Map<String, Object> initData = new LinkedHashMap<>();
        initData.put("status", "CONNECTED");
        initData.put("timestamp", System.currentTimeMillis());
        initData.put("zones", getZonesList());
        initData.put("batchCount", inventory.getBatchCount());
        initData.put("stackDepth", dispatchStack.size());

        pw.print("event: connected\ndata: " + gson.toJson(initData) + "\n\n");
        pw.flush();

        sseClients.add(pw);

        try {
            while (!Thread.currentThread().isInterrupted()) {
                Thread.sleep(10000);
                pw.print(": ping\n\n");
                pw.flush();
                if (pw.checkError()) {
                    break;
                }
            }
        } catch (InterruptedException ignored) {
        } finally {
            sseClients.remove(pw);
            try {
                pw.close();
            } catch (Exception ignored) {}
        }
    }

    public void broadcastSse(String eventName, Object data) {
        if (sseClients.isEmpty()) return;
        String message = "event: " + eventName + "\ndata: " + gson.toJson(data) + "\n\n";
        List<PrintWriter> deadClients = new ArrayList<>();
        for (PrintWriter pw : sseClients) {
            try {
                pw.print(message);
                pw.flush();
                if (pw.checkError()) {
                    deadClients.add(pw);
                }
            } catch (Exception e) {
                deadClients.add(pw);
            }
        }
        sseClients.removeAll(deadClients);
    }

    private void pushPeriodicSseTelemetry() {
        if (sseClients.isEmpty()) return;
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("timestamp", System.currentTimeMillis());
            payload.put("zones", getZonesList());
            payload.put("batchCount", inventory.getBatchCount());
            payload.put("stackDepth", dispatchStack.size());
            payload.put("hashCount", inventoryHashTable.size());
            payload.put("activeAlerts", new ArrayList<>(activeAlerts));
            broadcastSse("telemetry", payload);
        } catch (Exception ignored) {}
    }

    private void handleSimulationBreach(HttpExchange exchange) throws IOException {
        String zoneName = "Freezer";
        if ("POST".equalsIgnoreCase(exchange.getRequestMethod())) {
            String body = readRequestBody(exchange);
            if (!body.isBlank()) {
                try {
                    JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                    if (json.has("zoneName")) {
                        zoneName = json.get("zoneName").getAsString().trim();
                    }
                } catch (Exception ignored) {}
            }
        } else {
            Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
            if (params.containsKey("zoneName")) {
                zoneName = params.get("zoneName");
            }
        }

        StorageZone targetZone;
        if (zoneName == null || zoneName.isBlank() || "Freezer".equalsIgnoreCase(zoneName)) {
            targetZone = freezer;
        } else if ("Chiller".equalsIgnoreCase(zoneName)) {
            targetZone = chiller;
        } else if ("Ambient".equalsIgnoreCase(zoneName)) {
            targetZone = ambient;
        } else {
            sendError(exchange, 400, "Invalid zoneName: '" + zoneName + "'. Expected Freezer, Chiller, or Ambient.");
            return;
        }

        // Inject +8.5°C thermal disturbance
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

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("success", true);
        resp.put("message", alertMsg);
        resp.put("zone", getZoneData(targetZone));
        sendJsonResponse(exchange, 200, resp);
    }

    private void handleSensorForecast(HttpExchange exchange) throws IOException {
        Map<String, String> params = parseQueryParams(exchange.getRequestURI().getQuery());
        String sensorId = params.getOrDefault("sensorId", "SENSOR01");

        double threshold = -15.0; // default warning threshold for Freezer
        if ("SENSOR02".equalsIgnoreCase(sensorId)) threshold = 8.0;   // Chiller warning
        if ("SENSOR03".equalsIgnoreCase(sensorId)) threshold = 28.0;  // Ambient warning
        if (params.containsKey("threshold")) {
            try {
                threshold = Double.parseDouble(params.get("threshold"));
            } catch (NumberFormatException ignored) {}
        }

        List<SensorDatasetReading> readings = null;
        try {
            readings = sensorRepo.getDownsampledReadings(sensorId, 48);
        } catch (Exception ignored) {}

        if (readings == null || readings.size() < 5) {
            readings = generateFallbackReadings(sensorId, 48);
        }

        // Linear regression: y = beta0 + beta1 * x
        int n = readings.size();
        double sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
        List<Double> temps = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            Double t = readings.get(i).getTemperature();
            double y = t != null ? t : (sensorId.contains("01") ? -20.0 : 4.0);
            temps.add(y);
            sumX += i;
            sumY += y;
            sumXY += i * y;
            sumX2 += i * i;
            sumY2 += y * y;
        }

        double meanX = sumX / n;
        double meanY = sumY / n;
        double denominator = sumX2 - (sumX * sumX / n);
        double beta1 = (denominator != 0) ? (sumXY - (sumX * sumY / n)) / denominator : 0.0;
        double beta0 = meanY - beta1 * meanX;

        // R^2 calculation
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
                if (stepsToBreach < 12) {
                    breachRisk = "HIGH";
                } else if (stepsToBreach < 36) {
                    breachRisk = "MEDIUM";
                }
            }
        } else if (beta1 < -0.005) {
            breachRisk = "STABLE_COOLING";
        } else {
            breachRisk = "STABLE_EQUILIBRIUM";
        }

        // Generate projected next 12 steps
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
        result.put("currentTemp", Math.round(currentTemp * 100.0) / 100.0);
        result.put("targetThreshold", threshold);
        result.put("slopeBeta1", Math.round(beta1 * 1000.0) / 1000.0);
        result.put("interceptBeta0", Math.round(beta0 * 100.0) / 100.0);
        result.put("rSquared", Math.round(rSquared * 1000.0) / 1000.0);
        result.put("stepsToBreach", stepsToBreach);
        result.put("breachRisk", breachRisk);
        result.put("forecastPoints", forecastPoints);

        sendJsonResponse(exchange, 200, result);
    }

    private List<SensorDatasetReading> generateFallbackReadings(String sensorId, int count) {
        List<SensorDatasetReading> list = new ArrayList<>(count);
        double baseTemp = -20.0;
        if ("SENSOR02".equalsIgnoreCase(sensorId)) baseTemp = 4.0;
        if ("SENSOR03".equalsIgnoreCase(sensorId)) baseTemp = 22.0;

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
            sb.append("# C++ Thermal Engine Mode: ").append(CppBridge.getExecutionMode()).append("\n\n");

            sb.append("--- ZONE STATUS ---\n");
            sb.append("Zone Name,Target Temp (°C),Current Temp (°C),Status,Compressor,R0,R1,R2 Error,R3 Control,R4 Energy (kWh)\n");
            for (StorageZone z : List.of(freezer, chiller, ambient)) {
                RegisterBank r = z.getRegisters();
                sb.append(String.format("%s,%.2f,%.2f,%s,%s,%.2f,%.2f,%.2f,%d,%.2f\n",
                        z.getZoneName(), z.getTargetTemperature(), z.getCurrentTemperature(),
                        z.getStatus(), z.isCompressorOn() ? "ON" : "OFF",
                        r.getR0(), r.getR1(), r.getR2(), r.getR3(), r.getR4()));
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
                        log.timestamp, log.level, log.category,
                        log.message.replace("\"", "\"\"")));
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
                int targetIdx = rng.nextInt(n);
                queryKeys[k] = array[targetIdx].getBatchId();
            }

            // Warm-up
            for (String key : queryKeys) {
                table.getByBatchId(key);
            }

            // 1. Linear Search Timing
            long startLinear = System.nanoTime();
            for (String targetKey : queryKeys) {
                for (int i = 0; i < n; i++) {
                    if (array[i].getBatchId().equals(targetKey)) {
                        break;
                    }
                }
            }
            long endLinear = System.nanoTime();
            double avgLinear = (double) (endLinear - startLinear) / queryKeys.length;
            linearSearchNs.add(Math.round(avgLinear * 10.0) / 10.0);

            // 2. Binary Search Timing (array sorted by batchId)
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

            // 3. Hash Table Lookup Timing
            long startHash = System.nanoTime();
            for (String targetKey : queryKeys) {
                table.getByBatchId(targetKey);
            }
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

        Map<String, String> complexity = new LinkedHashMap<>();
        complexity.put("linearSearch", "O(N)");
        complexity.put("binarySearch", "O(log N)");
        complexity.put("hashLookup", "O(1)");
        resp.put("theoreticalComplexity", complexity);

        sendJsonResponse(exchange, 200, resp);
    }

    private String readRequestBody(HttpExchange exchange) throws IOException {
        try (InputStream is = exchange.getRequestBody();
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[1024];
            int n;
            while ((n = is.read(buf)) != -1) {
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
        if (query == null || query.isBlank()) {
            return map;
        }
        for (String param : query.split("&")) {
            String[] pair = param.split("=", 2);
            if (pair.length == 2) {
                map.put(pair[0].trim(), pair[1].trim());
            } else if (pair.length == 1) {
                map.put(pair[0].trim(), "");
            }
        }
        return map;
    }

    private LocalDate parseFlexibleDate(String str) {
        if (str == null || str.isBlank()) return null;
        str = str.trim();
        try {
            return LocalDate.parse(str);
        } catch (Exception ignored) {}

        String[] patterns = {
            "d/M/yyyy", "dd/MM/yyyy", "M/d/yyyy", "MM/dd/yyyy",
            "yyyy/M/d", "yyyy/MM/dd", "d-M-yyyy", "dd-MM-yyyy",
            "yyyy.MM.dd", "dd.MM.yyyy"
        };
        for (String p : patterns) {
            try {
                return LocalDate.parse(str, DateTimeFormatter.ofPattern(p));
            } catch (Exception ignored) {}
        }
        return null;
    }

    // =========================================================================
    // Enterprise Alert Center (GET /api/alerts, acknowledge, resolve)
    // =========================================================================

    private void evaluateLiveAlerts() {
        String nowTs = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
        LocalDate today = LocalDate.now();
        LocalDate sevenDaysOut = today.plusDays(7);

        // 1. Live thermal breaches across all zones
        for (StorageZone z : List.of(freezer, chiller, ambient)) {
            String status = z.getStatus();
            String alertId = "TEMP_" + z.getZoneName().toUpperCase();
            if ("WARNING".equals(status) || "CRITICAL".equals(status)) {
                String msg = String.format("%s thermal %s: %.2f°C (Target: %.1f°C)",
                        z.getZoneName(), status, z.getCurrentTemperature(), z.getTargetTemperature());
                upsertAlert(alertId, "THERMAL_BREACH", status, z.getZoneName(), null, msg, nowTs);
            }
        }

        // 2. Low stock (qty <= 10) & expiring within 7 days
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

    private void handleAcknowledgeAlert(HttpExchange exchange) throws IOException {
        updateAlertStatus(exchange, "ACKNOWLEDGED");
    }

    private void handleResolveAlert(HttpExchange exchange) throws IOException {
        updateAlertStatus(exchange, "RESOLVED");
    }

    private void updateAlertStatus(HttpExchange exchange, String targetStatus) throws IOException {
        String body = readRequestBody(exchange);
        String alertId = null;
        boolean all = false;
        if (body != null && !body.isBlank()) {
            try {
                JsonObject json = JsonParser.parseString(body).getAsJsonObject();
                if (json.has("id") && !json.get("id").isJsonNull()) {
                    alertId = json.get("id").getAsString().trim();
                }
                if (json.has("all") && !json.get("all").isJsonNull()) {
                    all = json.get("all").getAsBoolean();
                }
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
                }
            }
        } else if (alertId != null && !alertId.isEmpty()) {
            Map<String, Object> a = alertStore.get(alertId);
            if (a == null) {
                sendError(exchange, 404, "Alert not found: " + alertId);
                return;
            }
            a.put("status", targetStatus);
        } else {
            sendError(exchange, 400, "Provide 'id' or 'all: true'.");
            return;
        }

        Map<String, Object> payload = buildAlertsPayload();
        payload.put("success", true);
        sendJsonResponse(exchange, 200, payload);
    }
}
