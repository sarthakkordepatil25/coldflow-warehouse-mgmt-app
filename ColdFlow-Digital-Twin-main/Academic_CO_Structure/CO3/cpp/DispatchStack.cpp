// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Data Structures & Algorithms (DSA) | Course Outcome: CO3
// File    : DispatchStack.cpp
// Purpose : Custom LIFO Dispatch Stack implementation
// =============================================================================
#include "DispatchStack.h"
#include <algorithm>
#include <iostream>

namespace coldflow {

void DispatchStack::push(const DispatchedBatchRecord& record) {
    StackNode* newNode = new StackNode(record, topNode_);
    topNode_ = newNode;
    ++count_;
}

void DispatchStack::push(const std::string& batchId, const std::string& productId, const std::string& expiryDate, int quantity) {
    DispatchedBatchRecord rec;
    rec.batchId = batchId;
    rec.productId = productId;
    rec.expiryDate = expiryDate;
    rec.quantity = quantity;
    push(rec);
}

bool DispatchStack::pop(DispatchedBatchRecord& outRecord) {
    if (empty()) {
        return false;
    }
    StackNode* temp = topNode_;
    outRecord = temp->data;
    topNode_ = topNode_->next;
    delete temp;
    --count_;
    return true;
}

bool DispatchStack::peek(DispatchedBatchRecord& outRecord) const {
    if (empty()) {
        return false;
    }
    outRecord = topNode_->data;
    return true;
}

void DispatchStack::clear() {
    while (topNode_ != nullptr) {
        StackNode* temp = topNode_;
        topNode_ = topNode_->next;
        delete temp;
    }
    count_ = 0;
}

bool DispatchStack::undoLast(std::vector<ProductRecord>& inventory) {
    DispatchedBatchRecord lastDispatch;
    if (!pop(lastDispatch)) {
        std::cout << "[DispatchStack] Undo failed: dispatch history stack is empty.\n";
        return false;
    }

    std::cout << "[DispatchStack] Undoing dispatch of Batch " << lastDispatch.batchId
              << " (" << lastDispatch.quantity << " units of " << lastDispatch.productId << ")\n";

    // Find product in inventory and restore quantity
    auto it = std::find_if(inventory.begin(), inventory.end(), [&](const ProductRecord& item) {
        return item.batchId == lastDispatch.batchId || item.productId == lastDispatch.productId;
    });

    if (it != inventory.end()) {
        it->quantity += lastDispatch.quantity;
        std::cout << "[DispatchStack] Restored stock for product " << it->productId
                  << " -> new quantity: " << it->quantity << "\n";
    } else {
        // Re-insert product record if it was previously removed
        ProductRecord restored;
        restored.productId = lastDispatch.productId;
        restored.batchId = lastDispatch.batchId;
        restored.expiryDate = lastDispatch.expiryDate;
        restored.quantity = lastDispatch.quantity;
        inventory.push_back(restored);
        std::cout << "[DispatchStack] Product record re-created in inventory with "
                  << restored.quantity << " units.\n";
    }

    return true;
}

void DispatchStack::display() const {
    if (empty()) {
        std::cout << "[DispatchStack] Dispatch history stack is empty.\n";
        return;
    }
    std::cout << "[DispatchStack] Dispatched batch history (Most recent -> Oldest):\n";
    StackNode* curr = topNode_;
    int depth = 1;
    while (curr != nullptr) {
        std::cout << "  [" << depth << "] Batch " << curr->data.batchId
                  << " | Product " << curr->data.productId
                  << " | Expiry " << curr->data.expiryDate
                  << " | Qty Dispatched: " << curr->data.quantity << "\n";
        curr = curr->next;
        ++depth;
    }
}

}  // namespace coldflow
