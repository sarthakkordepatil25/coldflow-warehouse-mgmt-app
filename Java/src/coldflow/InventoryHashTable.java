package coldflow;

import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

/**
 * Custom Hash Table implementation (DSA CO5) for Product and Batch lookup.
 * Does NOT use java.util.HashMap or java.util.Hashtable.
 * Implements polynomial rolling hash and collision resolution via separate chaining.
 */
public class InventoryHashTable {

    public static class HashEntry {
        public String batchId;
        public String productName;
        public int quantity;
        public String expiryDate;
        public String zoneName;

        public HashEntry(Batch batch) {
            this.batchId = batch.getBatchId();
            this.productName = batch.getProductName();
            this.quantity = batch.getQuantity();
            this.expiryDate = batch.getExpiryDate() != null ? batch.getExpiryDate().toString() : "";
            this.zoneName = batch.getZoneName();
        }
    }

    public static class BucketView {
        public int bucketIndex;
        public int itemCount;
        public List<HashEntry> entries = new ArrayList<>();
    }

    private int numBuckets;
    private int size;
    private List<LinkedList<HashEntry>> table;

    public InventoryHashTable(int capacity) {
        this.numBuckets = Math.max(8, capacity);
        this.size = 0;
        this.table = new ArrayList<>(this.numBuckets);
        for (int i = 0; i < this.numBuckets; i++) {
            this.table.add(new LinkedList<>());
        }
    }

    // Polynomial rolling hash function: h = (sum(c * 31^(len-1-i))) % numBuckets
    public int hash(String key) {
        if (key == null || key.isEmpty()) return 0;
        long h = 0;
        for (int i = 0; i < key.length(); i++) {
            h = (h * 31 + (int) key.charAt(i)) % numBuckets;
        }
        return (int) Math.abs(h);
    }

    public synchronized void put(Batch batch) {
        if (batch == null || batch.getBatchId() == null) return;
        int bucket = hash(batch.getBatchId());
        LinkedList<HashEntry> chain = table.get(bucket);
        for (HashEntry entry : chain) {
            if (entry.batchId.equalsIgnoreCase(batch.getBatchId())) {
                entry.productName = batch.getProductName();
                entry.quantity = batch.getQuantity();
                entry.expiryDate = batch.getExpiryDate() != null ? batch.getExpiryDate().toString() : "";
                entry.zoneName = batch.getZoneName();
                return;
            }
        }
        chain.add(new HashEntry(batch));
        size++;

        // Auto re-hash if load factor exceeds 0.75
        if (getLoadFactor() > 0.75) {
            rehash(numBuckets * 2);
        }
    }

    public synchronized HashEntry getByBatchId(String batchId) {
        if (batchId == null) return null;
        int bucket = hash(batchId);
        LinkedList<HashEntry> chain = table.get(bucket);
        for (HashEntry entry : chain) {
            if (entry.batchId.equalsIgnoreCase(batchId)) {
                return entry;
            }
        }
        return null;
    }

    public synchronized HashEntry getByProductId(String productName) {
        if (productName == null || productName.isBlank()) return null;
        String needle = productName.trim().toLowerCase();
        HashEntry partialMatch = null;
        for (LinkedList<HashEntry> chain : table) {
            for (HashEntry entry : chain) {
                if (entry.productName != null) {
                    if (entry.productName.equalsIgnoreCase(needle)) {
                        return entry;
                    }
                    if (partialMatch == null && entry.productName.toLowerCase().contains(needle)) {
                        partialMatch = entry;
                    }
                }
            }
        }
        return partialMatch;
    }

    public synchronized boolean remove(String batchId) {
        if (batchId == null) return false;
        int bucket = hash(batchId);
        LinkedList<HashEntry> chain = table.get(bucket);
        for (int i = 0; i < chain.size(); i++) {
            if (chain.get(i).batchId.equalsIgnoreCase(batchId)) {
                chain.remove(i);
                size--;
                return true;
            }
        }
        return false;
    }

    public synchronized int size() {
        return size;
    }

    public synchronized int getCapacity() {
        return numBuckets;
    }

    public synchronized double getLoadFactor() {
        return (double) size / (double) numBuckets;
    }

    public synchronized int getCollisionCount() {
        int collisions = 0;
        for (LinkedList<HashEntry> chain : table) {
            if (chain.size() > 1) {
                collisions += (chain.size() - 1);
            }
        }
        return collisions;
    }

    public synchronized List<BucketView> getBucketViews() {
        List<BucketView> views = new ArrayList<>();
        for (int i = 0; i < numBuckets; i++) {
            BucketView bv = new BucketView();
            bv.bucketIndex = i;
            bv.itemCount = table.get(i).size();
            bv.entries.addAll(table.get(i));
            views.add(bv);
        }
        return views;
    }

    private void rehash(int newCapacity) {
        List<LinkedList<HashEntry>> oldTable = table;
        this.numBuckets = newCapacity;
        this.table = new ArrayList<>(this.numBuckets);
        for (int i = 0; i < this.numBuckets; i++) {
            this.table.add(new LinkedList<>());
        }
        this.size = 0;

        for (LinkedList<HashEntry> chain : oldTable) {
            for (HashEntry entry : chain) {
                int bucket = hash(entry.batchId);
                table.get(bucket).add(entry);
                size++;
            }
        }
    }

    public synchronized void syncFromBatches(List<Batch> batches) {
        for (LinkedList<HashEntry> chain : table) {
            chain.clear();
        }
        size = 0;
        if (batches != null) {
            for (Batch b : batches) {
                put(b);
            }
        }
    }
}
