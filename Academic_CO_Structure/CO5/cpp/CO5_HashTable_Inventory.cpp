// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Data Structures & Algorithms (DSA) | Course Outcome: CO5
// File    : CO5_HashTable_Inventory.cpp
// Purpose : Custom polynomial rolling hash table with separate chaining
// =============================================================================
// CO5_HashTable_Inventory.cpp
// Custom hash table for ProductRecord (lookup by batchId and productId).
// No use of std::unordered_map. Implements separate chaining with a polynomial/modulo hash.

#include <iostream>
#include <vector>
#include <list>
#include <string>
#include <iomanip>
#include <limits>
#include "InventoryRecord.h"

using namespace coldflow;

class InventoryHashTable {
public:
    explicit InventoryHashTable(std::size_t initBuckets = 16)
        : numBuckets_(initBuckets), size_(0) {
        buckets_.resize(numBuckets_);
    }

    // Polynomial hash function: h = (sum(c * 31^(len-1-i))) % numBuckets
    std::size_t hashFunction(const std::string& key) const {
        const std::size_t prime = 31;
        std::size_t hashVal = 0;
        for (char ch : key) {
            hashVal = (hashVal * prime + static_cast<unsigned char>(ch)) % numBuckets_;
        }
        return hashVal;
    }

    // Insert record with collision handling (separate chaining)
    void insert(const ProductRecord& record) {
        std::size_t idx = hashFunction(record.batchId);
        auto& chain = buckets_[idx];
        for (auto& item : chain) {
            if (item.batchId == record.batchId) {
                item = record; // update existing batch
                std::cout << "[HashTable] Updated existing batch " << record.batchId << " in bucket [" << idx << "]\n";
                return;
            }
        }
        chain.push_back(record);
        ++size_;
        std::cout << "[HashTable] Inserted batch " << record.batchId << " into bucket [" << idx << "]\n";

        // Check if rehash is needed (load factor > 0.75)
        if (loadFactor() > 0.75) {
            rehash(numBuckets_ * 2);
        }
    }

    // O(1) average lookup by batchId
    const ProductRecord* searchByBatchId(const std::string& batchId, std::size_t& outBucket) const {
        outBucket = hashFunction(batchId);
        const auto& chain = buckets_[outBucket];
        for (const auto& item : chain) {
            if (item.batchId == batchId) {
                return &item;
            }
        }
        return nullptr;
    }

    // Search by productId
    const ProductRecord* searchByProductId(const std::string& productId, std::size_t& outBucket) const {
        for (std::size_t i = 0; i < numBuckets_; ++i) {
            for (const auto& item : buckets_[i]) {
                if (item.productId == productId) {
                    outBucket = i;
                    return &item;
                }
            }
        }
        return nullptr;
    }

    // Delete by batchId
    bool remove(const std::string& batchId) {
        std::size_t idx = hashFunction(batchId);
        auto& chain = buckets_[idx];
        for (auto it = chain.begin(); it != chain.end(); ++it) {
            if (it->batchId == batchId) {
                chain.erase(it);
                --size_;
                std::cout << "[HashTable] Deleted batch " << batchId << " from bucket [" << idx << "]\n";
                return true;
            }
        }
        std::cout << "[HashTable] Batch " << batchId << " not found for deletion.\n";
        return false;
    }

    double loadFactor() const {
        return static_cast<double>(size_) / static_cast<double>(numBuckets_);
    }

    void displayStatus() const {
        std::cout << "\n============================================\n";
        std::cout << "Inventory Hash Table Status\n";
        std::cout << "============================================\n";
        std::cout << "Total Elements: " << size_ << "\n";
        std::cout << "Total Buckets:  " << numBuckets_ << "\n";
        std::cout << "Load Factor:    " << std::fixed << std::setprecision(3) << loadFactor() << "\n";
        std::cout << "Bucket Chain Layout:\n";
        std::size_t collisions = 0;
        for (std::size_t i = 0; i < numBuckets_; ++i) {
            std::cout << "  Bucket [" << std::setw(2) << i << "]: ";
            if (buckets_[i].empty()) {
                std::cout << "(empty)\n";
            } else {
                if (buckets_[i].size() > 1) {
                    collisions += (buckets_[i].size() - 1);
                }
                for (const auto& item : buckets_[i]) {
                    std::cout << "[" << item.batchId << " -> " << item.productId << " (qty:" << item.quantity << ")] -> ";
                }
                std::cout << "NULL\n";
            }
        }
        std::cout << "Total Collisions Resolved: " << collisions << "\n";
        std::cout << "============================================\n";
    }

    void rehash(std::size_t newBucketCount) {
        std::cout << "[HashTable] Re-hashing from " << numBuckets_ << " to " << newBucketCount << " buckets...\n";
        std::vector<std::list<ProductRecord>> oldBuckets = std::move(buckets_);
        numBuckets_ = newBucketCount;
        buckets_.clear();
        buckets_.resize(numBuckets_);
        size_ = 0;

        for (const auto& chain : oldBuckets) {
            for (const auto& item : chain) {
                insert(item);
            }
        }
    }

private:
    std::size_t numBuckets_;
    std::size_t size_;
    std::vector<std::list<ProductRecord>> buckets_;
};

void runMenuDemo() {
    InventoryHashTable table(8); // start with 8 buckets to demonstrate collision resolution

    // Pre-populate realistic ColdFlow batches
    table.insert({"P101", "B-101", "2026-08-22", 50});
    table.insert({"P101", "B-102", "2026-08-24", 15});
    table.insert({"P105", "B-105", "2026-10-10", 12});
    table.insert({"P130", "B-130", "2026-07-30", 0});
    table.insert({"P150", "B-150", "2026-11-01", 6});
    table.insert({"P200", "B-200", "2026-12-02", 78});

    int choice = 0;
    while (choice != 6) {
        std::cout << "\n--- ColdFlow CO5 Hash Table Inventory Menu ---\n";
        std::cout << "1) Insert New Batch Record\n";
        std::cout << "2) Search Record by Batch ID (O(1) Avg)\n";
        std::cout << "3) Search Record by Product ID\n";
        std::cout << "4) Delete Batch Record\n";
        std::cout << "5) Display Hash Table & Load Factor\n";
        std::cout << "6) Exit Demo\n";
        std::cout << "Enter choice (1-6): ";
        if (!(std::cin >> choice)) {
            std::cin.clear();
            std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n');
            continue;
        }
        std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n');

        if (choice == 1) {
            ProductRecord rec;
            std::cout << "Enter Batch ID (e.g. B-205): ";
            std::getline(std::cin, rec.batchId);
            std::cout << "Enter Product ID (e.g. P205): ";
            std::getline(std::cin, rec.productId);
            std::cout << "Enter Expiry Date (YYYY-MM-DD): ";
            std::getline(std::cin, rec.expiryDate);
            std::cout << "Enter Quantity: ";
            std::cin >> rec.quantity;
            table.insert(rec);
        } else if (choice == 2) {
            std::string batchId;
            std::cout << "Enter Batch ID to search: ";
            std::getline(std::cin, batchId);
            std::size_t bucket = 0;
            const ProductRecord* r = table.searchByBatchId(batchId, bucket);
            if (r) {
                std::cout << ">> Found in bucket [" << bucket << "]: Product=" << r->productId
                          << " | Expiry=" << r->expiryDate << " | Quantity=" << r->quantity << "\n";
            } else {
                std::cout << ">> Batch ID '" << batchId << "' not found.\n";
            }
        } else if (choice == 3) {
            std::string productId;
            std::cout << "Enter Product ID to search: ";
            std::getline(std::cin, productId);
            std::size_t bucket = 0;
            const ProductRecord* r = table.searchByProductId(productId, bucket);
            if (r) {
                std::cout << ">> Found matching Product ID in bucket [" << bucket << "]: Batch=" << r->batchId
                          << " | Expiry=" << r->expiryDate << " | Quantity=" << r->quantity << "\n";
            } else {
                std::cout << ">> Product ID '" << productId << "' not found.\n";
            }
        } else if (choice == 4) {
            std::string batchId;
            std::cout << "Enter Batch ID to delete: ";
            std::getline(std::cin, batchId);
            table.remove(batchId);
        } else if (choice == 5) {
            table.displayStatus();
        } else if (choice == 6) {
            std::cout << "Exiting CO5 Hash Table demo.\n";
        }
    }
}

int main() {
    runMenuDemo();
    return 0;
}
