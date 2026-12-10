// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Data Structures & Algorithms (DSA) | Course Outcome: CO3
// File    : DispatchStack.h
// Purpose : Custom LIFO Dispatch Stack interface for undo support
// =============================================================================
#ifndef DISPATCH_STACK_H
#define DISPATCH_STACK_H

#include <string>
#include <vector>
#include <iostream>
#include "InventoryRecord.h"

namespace coldflow {

struct DispatchedBatchRecord {
    std::string batchId;
    std::string productId;
    std::string expiryDate;
    int quantity = 0;
};

// Custom Stack Implementation (no std::stack)
// Uses dynamic node allocation (Linked Stack) to strictly adhere to DSA stack requirements
class DispatchStack {
public:
    DispatchStack() : topNode_(nullptr), count_(0) {}
    ~DispatchStack() { clear(); }

    // Disable copy for memory safety, enable move
    DispatchStack(const DispatchStack&) = delete;
    DispatchStack& operator=(const DispatchStack&) = delete;
    DispatchStack(DispatchStack&& other) noexcept : topNode_(other.topNode_), count_(other.count_) {
        other.topNode_ = nullptr;
        other.count_ = 0;
    }
    DispatchStack& operator=(DispatchStack&& other) noexcept {
        if (this != &other) {
            clear();
            topNode_ = other.topNode_;
            count_ = other.count_;
            other.topNode_ = nullptr;
            other.count_ = 0;
        }
        return *this;
    }

    void push(const DispatchedBatchRecord& record);
    void push(const std::string& batchId, const std::string& productId, const std::string& expiryDate, int quantity);

    bool pop(DispatchedBatchRecord& outRecord);
    bool peek(DispatchedBatchRecord& outRecord) const;

    bool empty() const { return topNode_ == nullptr; }
    std::size_t size() const { return count_; }
    void clear();

    // Undo operation: pops last dispatch and restores stock into the inventory vector
    bool undoLast(std::vector<ProductRecord>& inventory);

    void display() const;

private:
    struct StackNode {
        DispatchedBatchRecord data;
        StackNode* next;
        explicit StackNode(const DispatchedBatchRecord& rec, StackNode* nxt = nullptr)
            : data(rec), next(nxt) {}
    };

    StackNode* topNode_;
    std::size_t count_;
};

}  // namespace coldflow

#endif  // DISPATCH_STACK_H
