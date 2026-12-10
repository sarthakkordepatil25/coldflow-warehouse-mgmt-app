package coldflow;

import coldflow.database.BatchRepository;
import coldflow.database.DatabaseManager;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

public class InventoryManager implements InventoryOperations {
    private final FEFOHeap inventory;
    private final BatchRepository repository;
    private volatile boolean usingFallbackDemoData = false;
    private volatile long lastSyncEpochMs = 0L;

    // Configurable thresholds
    private static final int LOW_STOCK_THRESHOLD = 10;
    private static final int EXPIRY_WARNING_DAYS = 7;

    public enum UpdateStatus {
        SUCCESS,
        INVALID_QUANTITY,
        NOT_FOUND,
        CONFLICT,
        DATABASE_ERROR
    }

    public static class UpdateOutcome {
        public final UpdateStatus status;
        public final Batch currentBatch;

        public UpdateOutcome(UpdateStatus status, Batch currentBatch) {
            this.status = status;
            this.currentBatch = currentBatch;
        }
    }

    public InventoryManager() {
        inventory = new FEFOHeap();
        repository = new BatchRepository();
        loadInventoryFromDatabase();
    }

    public boolean isUsingFallbackDemoData() {
        return usingFallbackDemoData;
    }

    public long getLastSyncEpochMs() {
        return lastSyncEpochMs;
    }

    public synchronized void loadInventoryFromDatabase() {
        System.out.println("\nLoading inventory from Supabase...");

        try {
            List<Batch> batches = repository.getAllBatches();
            for (Batch batch : batches) {
                inventory.addBatch(batch);
            }
            usingFallbackDemoData = false;
            lastSyncEpochMs = System.currentTimeMillis();

            System.out.println(
                    "Successfully loaded " + batches.size() + " batches from Supabase."
            );
        } catch (RuntimeException e) {
            System.err.println("\n======================================");
            System.err.println("   COLDFLOW DATABASE WARNING");
            System.err.println("======================================");
            System.err.println("Unable to load inventory from Supabase: " + e.getMessage());
            System.err.println("Falling back to in-memory cold-chain inventory store...");
            System.err.println("======================================\n");

            SystemLogger.log("WARN", "DB", "Supabase offline or unreachable. Initializing in-memory fallback inventory.");
            usingFallbackDemoData = true;
            lastSyncEpochMs = System.currentTimeMillis();

            // Fallback demo inventory seeding (explicitly flagged via usingFallbackDemoData)
            inventory.addBatch(new Batch("CF001", "Frozen Vaccine Vials", 120, LocalDate.now().plusDays(4), "Freezer"));
            inventory.addBatch(new Batch("CF002", "Fresh Pasteurized Milk", 85, LocalDate.now().plusDays(2), "Chiller"));
            inventory.addBatch(new Batch("CF003", "Insulin Cartridges", 60, LocalDate.now().plusDays(10), "Chiller"));
            inventory.addBatch(new Batch("CF004", "Dry Saline Infusion Packs", 200, LocalDate.now().plusDays(60), "Ambient"));
            inventory.addBatch(new Batch("CF005", "Blood Plasma Units", 45, LocalDate.now().plusDays(1), "Freezer"));
            inventory.addBatch(new Batch("CF006", "Antibiotic Suspensions", 90, LocalDate.now().plusDays(15), "Ambient"));
            inventory.addBatch(new Batch("CF007", "Frozen Bakery Goods", 70, LocalDate.now().plusDays(20), "Freezer"));
            inventory.addBatch(new Batch("CF008", "Fresh Dairy Products", 55, LocalDate.now().plusDays(5), "Chiller"));
        }
    }

    /**
     * Synchronizes the in-memory FEFO heap with the centralized PostgreSQL database
     * so edits from Android, iOS, Windows, and Web clients remain consistent.
     */
    public synchronized boolean refreshFromDatabaseIfConnected() {
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) {
            return false;
        }
        try {
            List<Batch> dbBatches = repository.getAllBatches();
            // Clear existing heap safely
            for (Batch existing : inventory.getSnapshot()) {
                inventory.removeByBatchId(existing.getBatchId());
            }
            for (Batch b : dbBatches) {
                inventory.addBatch(b);
            }
            usingFallbackDemoData = false;
            lastSyncEpochMs = System.currentTimeMillis();
            return true;
        } catch (RuntimeException ex) {
            SystemLogger.log("WARN", "DB", "Database refresh skipped: " + ex.getMessage());
            return false;
        }
    }

    @Override
    public void addBatch(Batch batch) {
        tryAddBatch(batch);
    }

    public synchronized boolean tryAddBatch(Batch batch) {
        if (batch == null || batch.getBatchId() == null) {
            System.out.println("Invalid batch.");
            return false;
        }
        if (inventory.findByBatchId(batch.getBatchId()) != null) {
            return false;
        }

        boolean dbAvailable = DatabaseManager.isConfigured() && !DatabaseManager.isCircuitBreakerOpen();
        boolean dbSaved = false;
        if (dbAvailable) {
            try {
                dbSaved = repository.addBatch(batch);
            } catch (Exception e) {
                System.err.println("Database addBatch notice: " + e.getMessage());
            }
            if (!dbSaved && DatabaseManager.isConnected()) {
                // DB is online yet rejected the insert (e.g. duplicate primary key or constraint)
                return false;
            }
        }

        inventory.addBatch(batch);
        if (dbSaved) {
            usingFallbackDemoData = false;
            lastSyncEpochMs = System.currentTimeMillis();
            System.out.println("Batch successfully saved to Supabase and inventory.");
        } else {
            System.out.println("Supabase offline/unavailable; batch stored in in-memory FEFO inventory.");
        }

        return true;
    }

    @Override
    public synchronized void removeBatch(String batchId) {
        deleteBatch(batchId);
    }

    @Override
    public Batch getNextDispatchBatch() {
        return getNextBatch();
    }

    @Override
    public void displayInventory() {
        inventory.displayInventory();
    }

    @Override
    public int getInventoryCount() {
        return inventory.size();
    }

    public Batch getNextBatch() {
        return inventory.peekNextBatch();
    }

    public synchronized Batch dispatchNextBatch() {
        LocalDate today = LocalDate.now();
        List<Batch> batches = inventory.getSnapshot();
        Batch nextEligibleBatch = null;

        for (Batch batch : batches) {
            if (batch.getQuantity() <= 0 || batch.getExpiryDate() == null) continue;
            if (batch.getExpiryDate().isBefore(today)) continue;
            if (nextEligibleBatch == null || batch.compareTo(nextEligibleBatch) < 0) {
                nextEligibleBatch = batch;
            }
        }

        if (nextEligibleBatch == null) {
            System.out.println("No valid, unexpired batch is available for dispatch.");
            return null;
        }

        String batchId = nextEligibleBatch.getBatchId();
        try {
            repository.deleteBatch(batchId);
        } catch (Exception e) {
            System.err.println("Supabase dispatch notice: " + e.getMessage());
        }

        Batch dispatchedBatch = inventory.removeByBatchId(batchId);
        if (dispatchedBatch != null) {
            lastSyncEpochMs = System.currentTimeMillis();
            System.out.println("Successfully dispatched batch: " + batchId);
        }
        return dispatchedBatch;
    }

    public synchronized Batch dispatchBatch(String batchId) {
        if (batchId == null || batchId.isBlank()) {
            return dispatchNextBatch();
        }
        Batch b = inventory.findByBatchId(batchId);
        if (b == null) {
            return null;
        }
        try {
            repository.deleteBatch(batchId);
        } catch (Exception e) {
            System.err.println("Supabase dispatch notice: " + e.getMessage());
        }
        Batch dispatchedBatch = inventory.removeByBatchId(batchId);
        if (dispatchedBatch != null) {
            lastSyncEpochMs = System.currentTimeMillis();
            System.out.println("Successfully dispatched batch: " + batchId);
        }
        return dispatchedBatch;
    }

    public int getBatchCount() {
        return inventory.size();
    }

    public boolean isEmpty() {
        return inventory.isEmpty();
    }

    public Batch searchBatch(String batchId) {
        return inventory.findByBatchId(batchId);
    }

    public List<Batch> searchBatch(String productName, String zoneName) {
        List<Batch> result = new ArrayList<>();
        for (Batch batch : inventory.getSnapshot()) {
            boolean productMatches = batch.getProductName() != null
                    && batch.getProductName().equalsIgnoreCase(productName);
            boolean zoneMatches = batch.getZoneName() != null
                    && batch.getZoneName().equalsIgnoreCase(zoneName);
            if (productMatches && zoneMatches) {
                result.add(batch);
            }
        }
        return result;
    }

    public List<Batch> searchProduct(String productName) {
        return inventory.findByProductName(productName);
    }

    public synchronized boolean updateBatchQuantity(String batchId, int newQuantity) {
        UpdateOutcome outcome = updateBatchQuantityStrict(batchId, newQuantity, null);
        return outcome.status == UpdateStatus.SUCCESS;
    }

    /**
     * Updates batch quantity with optional optimistic concurrency check (expectedQuantity)
     * to prevent stale offline mobile/desktop queues from silently overwriting newer updates.
     */
    public synchronized UpdateOutcome updateBatchQuantityStrict(String batchId, int newQuantity, Integer expectedQuantity) {
        if (newQuantity < 0) {
            return new UpdateOutcome(UpdateStatus.INVALID_QUANTITY, null);
        }
        Batch existing = inventory.findByBatchId(batchId);
        if (existing == null) {
            return new UpdateOutcome(UpdateStatus.NOT_FOUND, null);
        }
        if (expectedQuantity != null && existing.getQuantity() != expectedQuantity.intValue()) {
            return new UpdateOutcome(UpdateStatus.CONFLICT, existing);
        }

        if (DatabaseManager.isConfigured() && !DatabaseManager.isCircuitBreakerOpen()) {
            try {
                boolean dbOk = repository.updateQuantity(batchId, newQuantity);
                if (!dbOk && DatabaseManager.isConnected()) {
                    return new UpdateOutcome(UpdateStatus.DATABASE_ERROR, existing);
                }
            } catch (Exception e) {
                System.err.println("Supabase update notice: " + e.getMessage());
            }
        }

        boolean updated = inventory.updateQuantity(batchId, newQuantity);
        if (updated) {
            lastSyncEpochMs = System.currentTimeMillis();
            return new UpdateOutcome(UpdateStatus.SUCCESS, inventory.findByBatchId(batchId));
        }
        return new UpdateOutcome(UpdateStatus.NOT_FOUND, null);
    }

    public synchronized Batch deleteBatch(String batchId) {
        Batch existing = inventory.findByBatchId(batchId);
        if (existing == null) {
            return null;
        }
        try {
            repository.deleteBatch(batchId);
        } catch (Exception e) {
            System.err.println("Supabase delete notice: " + e.getMessage());
        }
        Batch removed = inventory.removeByBatchId(batchId);
        if (removed != null) {
            lastSyncEpochMs = System.currentTimeMillis();
        }
        return removed;
    }

    public List<Batch> getAllBatches() {
        return inventory.getSnapshot();
    }

    public List<Batch> getBatchesByZone(String zoneName) {
        List<Batch> result = new ArrayList<>();
        for (Batch batch : inventory.getSnapshot()) {
            if (batch.getZoneName() != null && batch.getZoneName().equalsIgnoreCase(zoneName)) {
                result.add(batch);
            }
        }
        return result;
    }

    public void displayZoneInventory(String zoneName) {
        List<Batch> batches = getBatchesByZone(zoneName);
        System.out.println("\n--- " + zoneName + " Inventory ---");
        if (batches.isEmpty()) {
            System.out.println("No batches in this zone.");
            return;
        }
        for (Batch batch : batches) {
            System.out.println(batch);
        }
    }

    public List<Batch> getExpiredBatches() {
        List<Batch> result = new ArrayList<>();
        LocalDate today = LocalDate.now();
        for (Batch batch : inventory.getSnapshot()) {
            if (batch.getExpiryDate() != null && batch.getExpiryDate().isBefore(today)) {
                result.add(batch);
            }
        }
        return result;
    }

    public List<Batch> getBatchesExpiringSoon() {
        List<Batch> result = new ArrayList<>();
        LocalDate today = LocalDate.now();
        LocalDate warningDate = today.plusDays(EXPIRY_WARNING_DAYS);
        for (Batch batch : inventory.getSnapshot()) {
            LocalDate expiryDate = batch.getExpiryDate();
            if (expiryDate != null && !expiryDate.isBefore(today) && !expiryDate.isAfter(warningDate)) {
                result.add(batch);
            }
        }
        return result;
    }

    public List<Batch> getLowStockBatches() {
        List<Batch> result = new ArrayList<>();
        for (Batch batch : inventory.getSnapshot()) {
            if (batch.getQuantity() > 0 && batch.getQuantity() <= LOW_STOCK_THRESHOLD) {
                result.add(batch);
            }
        }
        return result;
    }

    public List<Batch> getOutOfStockBatches() {
        List<Batch> result = new ArrayList<>();
        for (Batch batch : inventory.getSnapshot()) {
            if (batch.getQuantity() <= 0) {
                result.add(batch);
            }
        }
        return result;
    }

    public void displayExpiryAlerts() {
        List<Batch> expired = getExpiredBatches();
        List<Batch> expiringSoon = getBatchesExpiringSoon();
        System.out.println("\n========== EXPIRY ALERTS ==========");
        System.out.println("\nExpired batches: " + expired.size());
        for (Batch batch : expired) System.out.println("[EXPIRED] " + batch);
        System.out.println("\nBatches expiring within " + EXPIRY_WARNING_DAYS + " days: " + expiringSoon.size());
        for (Batch batch : expiringSoon) System.out.println("[EXPIRING SOON] " + batch);
        System.out.println("===================================");
    }

    public void displayStockAlerts() {
        List<Batch> lowStock = getLowStockBatches();
        List<Batch> outOfStock = getOutOfStockBatches();
        System.out.println("\n========== STOCK ALERTS ==========");
        System.out.println("\nLow-stock batches: " + lowStock.size());
        for (Batch batch : lowStock) System.out.println("[LOW STOCK] " + batch);
        System.out.println("\nOut-of-stock batches: " + outOfStock.size());
        for (Batch batch : outOfStock) System.out.println("[OUT OF STOCK] " + batch);
        System.out.println("==================================");
    }
}
