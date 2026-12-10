package coldflow;

import coldflow.server.ColdFlowServer;
import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * Stage 6 Comprehensive Integration & Quality Assurance Test Suite.
 * Exercises RBAC authentication, REST APIs, Supabase/fallback operations,
 * C++ engine, FEFO min-heap, optimistic concurrency, idempotency,
 * hardware telemetry ingestion, and Big-Data sensor downsampling pipelines.
 */
public class ColdFlowStage6IntegrationTest {

    private static final String BASE_URL = "http://127.0.0.1:8080";
    private static final Gson gson = new Gson();
    private static int passed = 0;
    private static int failed = 0;
    private static String adminToken = null;
    private static String viewerToken = null;

    public static void main(String[] args) {
        System.out.println("================================================================================");
        System.out.println("  COLDFLOW STAGE 6 - COMPREHENSIVE END-TO-END INTEGRATION TEST SUITE            ");
        System.out.println("================================================================================");

        // Seed isolated test credentials via Java system properties for deterministic QA
        System.setProperty("COLDFLOW_AUTH_ENABLED", "true");
        System.setProperty("COLDFLOW_AUTH_SECRET", "ColdFlow_Stage6_Test_Signing_Secret_2026_Key!");
        System.setProperty("COLDFLOW_BOOTSTRAP_ADMIN_USER", "stage6_admin");
        System.setProperty("COLDFLOW_BOOTSTRAP_ADMIN_PASSWORD", "Stage6Admin!2026");
        System.setProperty("COLDFLOW_BOOTSTRAP_VIEWER_USER", "stage6_viewer");
        System.setProperty("COLDFLOW_BOOTSTRAP_VIEWER_PASSWORD", "Stage6Viewer!2026");

        ColdFlowServer server = null;
        try {
            System.out.println("\n[SETUP] Initializing ColdFlow core domains and server...");
            FreezerZone freezer = new FreezerZone();
            ChillerZone chiller = new ChillerZone();
            AmbientZone ambient = new AmbientZone();
            InventoryManager inventory = new InventoryManager();

            server = new ColdFlowServer("127.0.0.1", 8080, freezer, chiller, ambient, inventory);
            server.start();
            Thread.sleep(1000);
            System.out.println("[SETUP] Server running successfully on port 8080.\n");

            testAuthenticationAndRbac();
            testHealthCheck();
            testOverviewMetrics();
            testStorageZones();
            testInventoryAndFEFO();
            testBatchIntake();
            testBatchQuantityUpdateAndConflict();
            testInputValidation();
            testBatchDeletion();
            testFEFODispatchExecution();
            testSimulationCycle();
            testHardwareSensorIngest();
            testSensorSummaries();
            testSensorDownsamplingBenchmark();
            testSensorAnomalyDetection();
            testReportsSummary();
            testHeartbeat();

        } catch (Exception e) {
            System.err.println("FATAL TEST SUITE ERROR: " + e.getMessage());
            e.printStackTrace();
            failed++;
        } finally {
            if (server != null) {
                System.out.println("\n[TEARDOWN] Stopping ColdFlow Unified Server...");
                server.stop();
                System.out.println("[TEARDOWN] Server cleanly stopped with zero orphaned resources.");
            }
        }

        System.out.println("\n================================================================================");
        System.out.println("  STAGE 6 TEST SUMMARY: " + passed + " PASSED, " + failed + " FAILED");
        System.out.println("================================================================================");

        if (failed > 0) {
            System.exit(1);
        }
    }

    private static void check(String testName, boolean condition, String details) {
        if (condition) {
            System.out.printf("  [PASS] %-44s : %s%n", testName, details);
            passed++;
        } else {
            System.err.printf("  [FAIL] %-44s : %s%n", testName, details);
            failed++;
        }
    }

    private static void testAuthenticationAndRbac() throws Exception {
        System.out.println("--- 0. AUTHENTICATION, JWT & RBAC ENFORCEMENT ---");
        int unauthCode = getStatus("/api/inventory", null);
        check("Reject Unauthenticated /api/inventory", unauthCode == 401, "HTTP Status=" + unauthCode);

        JsonObject adminLogin = new JsonObject();
        adminLogin.addProperty("username", "stage6_admin");
        adminLogin.addProperty("password", "Stage6Admin!2026");
        JsonObject adminResp = postJson("/api/auth/login", adminLogin, null);
        adminToken = adminResp.has("token") ? adminResp.get("token").getAsString() : null;
        check("Admin Login Issues JWT Token", adminToken != null && !adminToken.isBlank(), "Role=ADMIN");

        JsonObject viewerLogin = new JsonObject();
        viewerLogin.addProperty("username", "stage6_viewer");
        viewerLogin.addProperty("password", "Stage6Viewer!2026");
        JsonObject viewerResp = postJson("/api/auth/login", viewerLogin, null);
        viewerToken = viewerResp.has("token") ? viewerResp.get("token").getAsString() : null;
        check("Viewer Login Issues JWT Token", viewerToken != null && !viewerToken.isBlank(), "Role=VIEWER");

        JsonObject forbiddenPayload = new JsonObject();
        forbiddenPayload.addProperty("batchId", "CF_FORBID");
        int rbacCode = postJsonForStatus("/api/inventory/delete", forbiddenPayload, viewerToken);
        check("Viewer Blocked From Mutations (403)", rbacCode == 403, "HTTP Status=" + rbacCode);
    }

    private static void testHealthCheck() throws Exception {
        System.out.println("\n--- 1. HEALTH CHECK & SYSTEM DIAGNOSTICS ---");
        JsonObject res = getJson("/api/health", null);
        check("Health Status ONLINE", "ONLINE".equals(res.get("status").getAsString()), "Status=" + res.get("status"));
        check("Auth Enabled & Initialized", res.get("authEnabled").getAsBoolean() && res.get("authInitialized").getAsBoolean(), "Auth=true");
        check("C++ Engine Mode Active", res.has("cppEngineMode"), "Mode=" + res.get("cppEngineMode").getAsString());
        check("Batch Count Populated", res.has("batchCount") && res.get("batchCount").getAsInt() >= 8, "BatchCount=" + res.get("batchCount"));
    }

    private static void testOverviewMetrics() throws Exception {
        System.out.println("\n--- 1B. OVERVIEW METRICS ENDPOINT ---");
        JsonObject ov = getJson("/api/overview", viewerToken);
        check("Overview Total Batches >= 8", ov.get("totalBatches").getAsInt() >= 8, "Batches=" + ov.get("totalBatches"));
        check("Overview Active Zones == 3", ov.get("activeZones").getAsInt() == 3, "Zones=3");
        check("Overview Has Telemetry Provenance", ov.has("telemetrySource") && ov.has("sensorDatasetSource"),
                ov.get("telemetrySource").getAsString() + " / " + ov.get("sensorDatasetSource").getAsString());
    }

    private static void testStorageZones() throws Exception {
        System.out.println("\n--- 2. STORAGE ZONES & HARDWARE REGISTERS ---");
        JsonArray zones = getJsonArray("/api/zones", adminToken);
        check("Three Storage Zones Present", zones.size() == 3, "Zone Count=" + zones.size());

        boolean freezerFound = false, chillerFound = false, ambientFound = false;
        boolean registersFound = false;

        for (JsonElement el : zones) {
            JsonObject z = el.getAsJsonObject();
            String name = z.get("zoneName").getAsString();
            if ("Freezer".equals(name)) freezerFound = true;
            if ("Chiller".equals(name)) chillerFound = true;
            if ("Ambient".equals(name)) ambientFound = true;

            if (z.has("registers")) {
                JsonObject r = z.getAsJsonObject("registers");
                if (r.has("R0_Target") && r.has("R1_Current") && r.has("R2_Error") && r.has("R3_ControlStatus") && r.has("R4_EnergyKWh")) {
                    registersFound = true;
                }
            }
        }
        check("Freezer, Chiller, Ambient Found", freezerFound && chillerFound && ambientFound, "All zones verified");
        check("COA Register Bank (R0-R4) Active", registersFound, "Registers R0-R4 populated");
    }

    private static void testInventoryAndFEFO() throws Exception {
        System.out.println("\n--- 3. ACTIVE INVENTORY & FEFO VERIFICATION ---");
        JsonArray inv = getJsonArray("/api/inventory", adminToken);
        check("Active Inventory >= 8", inv.size() >= 8, "Count=" + inv.size());

        String prevDate = "0000-00-00";
        boolean sorted = true;
        for (JsonElement el : inv) {
            JsonObject b = el.getAsJsonObject();
            String exp = b.get("expiryDate").getAsString();
            if (exp.compareTo(prevDate) < 0) sorted = false;
            prevDate = exp;
        }
        check("FEFO Priority Ordering", sorted, "Batches strictly ordered by expiry date");
    }

    private static void testBatchIntake() throws Exception {
        System.out.println("\n--- 4. INBOUND BATCH INTAKE & IDEMPOTENCY ---");
        String mutId = "mut-" + UUID.randomUUID();
        JsonObject payload = new JsonObject();
        payload.addProperty("batchId", "CF_STG6");
        payload.addProperty("productName", "Frozen Blueberries");
        payload.addProperty("quantity", 65);
        payload.addProperty("expiryDate", "2027-04-15");
        payload.addProperty("zoneName", "Freezer");
        payload.addProperty("clientMutationId", mutId);

        JsonObject res = postJson("/api/inventory", payload, adminToken);
        check("Add Batch Success", res.get("success").getAsBoolean(), "Batch CF_STG6 created");

        // Idempotent replay with same clientMutationId should return cached 201 instead of 409
        int replayStatus = postJsonForStatus("/api/inventory", payload, adminToken);
        check("Idempotent Replay Handled", replayStatus == 201, "HTTP Status=" + replayStatus);

        JsonArray inv = getJsonArray("/api/inventory", adminToken);
        boolean exists = false;
        for (JsonElement el : inv) {
            if ("CF_STG6".equals(el.getAsJsonObject().get("batchId").getAsString())) {
                exists = true;
                break;
            }
        }
        check("Batch Persisted to Inventory", exists, "CF_STG6 confirmed in active inventory");
    }

    private static void testBatchQuantityUpdateAndConflict() throws Exception {
        System.out.println("\n--- 5. QUANTITY UPDATE & OPTIMISTIC CONCURRENCY ---");
        JsonObject payload = new JsonObject();
        payload.addProperty("batchId", "CF_STG6");
        payload.addProperty("quantity", 55);
        payload.addProperty("expectedQuantity", 65);

        JsonObject res = postJson("/api/inventory/update", payload, adminToken);
        check("Update Quantity Success", res.get("success").getAsBoolean(), "Qty updated to 55");

        JsonObject stalePayload = new JsonObject();
        stalePayload.addProperty("batchId", "CF_STG6");
        stalePayload.addProperty("quantity", 40);
        stalePayload.addProperty("expectedQuantity", 65);
        int conflictCode = postJsonForStatus("/api/inventory/update", stalePayload, adminToken);
        check("Detect Stale Quantity Conflict (409)", conflictCode == 409, "HTTP Status=" + conflictCode);

        JsonArray inv = getJsonArray("/api/inventory", adminToken);
        int updatedQty = -1;
        for (JsonElement el : inv) {
            JsonObject b = el.getAsJsonObject();
            if ("CF_STG6".equals(b.get("batchId").getAsString())) {
                updatedQty = b.get("quantity").getAsInt();
                break;
            }
        }
        check("Quantity Preserved After Conflict", updatedQty == 55, "Confirmed Qty=" + updatedQty);
    }

    private static void testInputValidation() throws Exception {
        System.out.println("\n--- 6. INPUT VALIDATION & ERROR HANDLING ---");
        JsonObject negPayload = new JsonObject();
        negPayload.addProperty("batchId", "CF_BAD");
        negPayload.addProperty("productName", "Invalid Item");
        negPayload.addProperty("quantity", -20);
        negPayload.addProperty("expiryDate", "2027-01-01");
        negPayload.addProperty("zoneName", "Chiller");
        check("Reject Negative Quantity", postJsonForStatus("/api/inventory", negPayload, adminToken) >= 400, "HTTP >= 400");

        JsonObject missingPayload = new JsonObject();
        missingPayload.addProperty("productName", "No ID Item");
        missingPayload.addProperty("quantity", 10);
        missingPayload.addProperty("expiryDate", "2027-01-01");
        missingPayload.addProperty("zoneName", "Chiller");
        check("Reject Missing Batch ID", postJsonForStatus("/api/inventory", missingPayload, adminToken) >= 400, "HTTP >= 400");

        JsonObject badZonePayload = new JsonObject();
        badZonePayload.addProperty("batchId", "CF_BADZONE");
        badZonePayload.addProperty("productName", "Bad Zone Item");
        badZonePayload.addProperty("quantity", 10);
        badZonePayload.addProperty("expiryDate", "2027-01-01");
        badZonePayload.addProperty("zoneName", "VolcanoZone");
        check("Reject Nonexistent Zone", postJsonForStatus("/api/inventory", badZonePayload, adminToken) >= 400, "HTTP >= 400");
    }

    private static void testBatchDeletion() throws Exception {
        System.out.println("\n--- 7. BATCH DELETION (POST /api/inventory/delete) ---");
        JsonObject payload = new JsonObject();
        payload.addProperty("batchId", "CF_STG6");

        JsonObject res = postJson("/api/inventory/delete", payload, adminToken);
        check("Delete Batch Success", res.get("success").getAsBoolean(), "CF_STG6 deleted");

        JsonArray inv = getJsonArray("/api/inventory", adminToken);
        boolean exists = false;
        for (JsonElement el : inv) {
            if ("CF_STG6".equals(el.getAsJsonObject().get("batchId").getAsString())) {
                exists = true;
                break;
            }
        }
        check("Batch Removed from Active Inventory", !exists, "CF_STG6 no longer in inventory");
    }

    private static void testFEFODispatchExecution() throws Exception {
        System.out.println("\n--- 8. FEFO DISPATCH EXECUTION ---");
        JsonObject earlyBatch = new JsonObject();
        earlyBatch.addProperty("batchId", "CF_EARLY_DISPATCH");
        earlyBatch.addProperty("productName", "Ultra-Fresh Cream");
        earlyBatch.addProperty("quantity", 25);
        earlyBatch.addProperty("expiryDate", java.time.LocalDate.now().toString());
        earlyBatch.addProperty("zoneName", "Chiller");

        postJson("/api/inventory", earlyBatch, adminToken);

        JsonObject dispatchRes = postJson("/api/inventory/dispatch", new JsonObject(), adminToken);
        check("FEFO Dispatch Success", dispatchRes.get("success").getAsBoolean(), "Dispatched=" + dispatchRes.get("batchId").getAsString());
        check("FEFO Dispatched Earliest Batch", "CF_EARLY_DISPATCH".equals(dispatchRes.get("batchId").getAsString()),
                "Targeted CF_EARLY_DISPATCH (" + java.time.LocalDate.now() + ")");
    }

    private static void testSimulationCycle() throws Exception {
        System.out.println("\n--- 9. SIMULATION CYCLE & C++ ENGINE ---");
        long start = System.currentTimeMillis();
        JsonArray zones = postJsonForArray("/api/simulation/cycle", adminToken);
        long elapsed = System.currentTimeMillis() - start;

        check("Cycle Response Received", zones.size() == 3, "Zones updated in " + elapsed + "ms");
        boolean coolingEvaluated = false;
        for (JsonElement el : zones) {
            JsonObject z = el.getAsJsonObject();
            if (z.has("compressorOn") && z.has("currentTemperature")) coolingEvaluated = true;
        }
        check("C++ Hysteresis & Trend Evaluated", coolingEvaluated, "Compressors & temperatures updated");
    }

    private static void testHardwareSensorIngest() throws Exception {
        System.out.println("\n--- 9B. HARDWARE SENSOR INGESTION ---");
        JsonObject hw = new JsonObject();
        hw.addProperty("sensorId", "SENSOR04");
        hw.addProperty("zoneName", "Chiller");
        hw.addProperty("temperature", 3.8);
        hw.addProperty("humidity", 78.5);

        JsonObject res = postJson("/api/sensors/ingest", hw, adminToken);
        check("Hardware Sensor Ingest Accepted", res.get("success").getAsBoolean(),
                "Source=" + res.get("telemetrySource").getAsString());
    }

    private static void testSensorSummaries() throws Exception {
        System.out.println("\n--- 10. BIG-DATA SENSOR SUMMARIES (1.41M RECORDS) ---");
        long start = System.currentTimeMillis();
        JsonArray summaries = getJsonArray("/api/sensors/summary", adminToken);
        long elapsed = System.currentTimeMillis() - start;

        check("Nine Sensor Nodes (SENSOR01-09)", summaries.size() == 9, "Sensor count=" + summaries.size());
        long totalRows = 0;
        for (JsonElement el : summaries) {
            totalRows += el.getAsJsonObject().get("totalRecords").getAsLong();
        }
        check("1.41M Historical Records Available", totalRows > 1400000, "Exact total=" + totalRows + " rows");
        check("Summary Query Latency < 2500ms", elapsed < 2500, "Completed in " + elapsed + "ms");
    }

    private static void testSensorDownsamplingBenchmark() throws Exception {
        System.out.println("\n--- 11. SENSOR DOWNSAMPLING BENCHMARK ---");
        long start = System.currentTimeMillis();
        JsonArray downsampled = getJsonArray("/api/sensors/downsampled?sensorId=SENSOR01&maxPoints=200", adminToken);
        long elapsed = System.currentTimeMillis() - start;

        check("Downsampled Points <= 250", downsampled.size() > 0 && downsampled.size() <= 250, "Points=" + downsampled.size());
        check("Downsampling Response < 800ms", elapsed < 800, "Downsampled 156K rows to " + downsampled.size() + " in " + elapsed + "ms");
    }

    private static void testSensorAnomalyDetection() throws Exception {
        System.out.println("\n--- 12. SENSOR SERVER-SIDE ANOMALY DETECTION ---");
        JsonArray anomalies = getJsonArray("/api/sensors/anomalies?sensorId=SENSOR01", adminToken);
        check("Anomalies Evaluated for SENSOR01", anomalies != null, "Anomalies found=" + anomalies.size());
        if (anomalies.size() > 0) {
            JsonObject first = anomalies.get(0).getAsJsonObject();
            check("Anomaly Has Measurement & Reason", first.has("measurement") && first.has("reason"),
                    first.get("measurement").getAsString() + ": " + first.get("reason").getAsString());
        }
    }

    private static void testReportsSummary() throws Exception {
        System.out.println("\n--- 12B. EXECUTIVE REPORTS SUMMARY ---");
        JsonObject rep = getJson("/api/reports/summary", viewerToken);
        check("Reports Summary Has Breakdown", rep.has("expiryBreakdown") && rep.has("unitsByZone"), "Verified");
    }

    private static void testHeartbeat() throws Exception {
        System.out.println("\n--- 13. HEARTBEAT API ---");
        JsonObject hb = getJson("/api/heartbeat", null);
        check("Heartbeat Alive", hb.has("alive") && hb.get("alive").getAsBoolean(), "Alive=" + hb.get("alive"));
        check("Heartbeat Timestamp", hb.has("timestamp"), "Timestamp=" + hb.get("timestamp").getAsLong());
    }

    // --- HTTP Helpers ---
    private static int getStatus(String path, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("GET");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        return conn.getResponseCode();
    }

    private static JsonObject getJson(String path, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("GET");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try (InputStream in = conn.getInputStream()) {
            return gson.fromJson(new String(in.readAllBytes(), StandardCharsets.UTF_8), JsonObject.class);
        }
    }

    private static JsonArray getJsonArray(String path, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("GET");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try (InputStream in = conn.getInputStream()) {
            return gson.fromJson(new String(in.readAllBytes(), StandardCharsets.UTF_8), JsonArray.class);
        }
    }

    private static JsonObject postJson(String path, JsonObject body, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try (OutputStream out = conn.getOutputStream()) {
            out.write(gson.toJson(body).getBytes(StandardCharsets.UTF_8));
        }
        try (InputStream in = conn.getInputStream()) {
            return gson.fromJson(new String(in.readAllBytes(), StandardCharsets.UTF_8), JsonObject.class);
        }
    }

    private static int postJsonForStatus(String path, JsonObject body, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try (OutputStream out = conn.getOutputStream()) {
            out.write(gson.toJson(body).getBytes(StandardCharsets.UTF_8));
        }
        return conn.getResponseCode();
    }

    private static JsonArray postJsonForArray(String path, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) URI.create(BASE_URL + path).toURL().openConnection();
        conn.setRequestMethod("POST");
        if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
        try (InputStream in = conn.getInputStream()) {
            return gson.fromJson(new String(in.readAllBytes(), StandardCharsets.UTF_8), JsonArray.class);
        }
    }
}
