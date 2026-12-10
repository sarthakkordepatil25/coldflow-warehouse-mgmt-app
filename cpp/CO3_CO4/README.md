# ColdFlow DSA Module: CO3, CO4, and CO5

This module contains modular, production-ready C++20 implementations of warehouse inventory logic covering:

- **CO3:** FIFO Alert Queue, FEFO Priority Queue (Min-Heap), and **Custom Dispatch Stack** with **Undo Last Dispatch**
- **CO4:** Linear Search, Binary Search, and Multi-Key Sorting (by Expiry Date, Quantity, and Product ID)
- **CO5:** Custom Hash Table with polynomial rolling hash and separate chaining collision resolution

---

## Folder Layout

```text
cpp/
└── CO3_CO4/
    ├── InventoryRecord.h
    ├── InventoryRecord.cpp
    ├── QueueAlert.h
    ├── QueueAlert.cpp
    ├── FEFOPriorityQueue.h
    ├── FEFOPriorityQueue.cpp
    ├── DispatchStack.h          <-- CO3 Custom Stack & Undo Last Dispatch
    ├── DispatchStack.cpp
    ├── SearchInventory.h
    ├── SearchInventory.cpp
    ├── SortInventory.h
    ├── SortInventory.cpp
    ├── ColdFlow_CO3_CO4.cpp     <-- Integrated CO3 & CO4 Demo Harness
    ├── CO5_HashTable_Inventory.cpp <-- CO5 Custom Hash Table & Menu Demo
    └── README.md
```

---

## 1. Compilation & Execution: CO3 & CO4 Integrated Demo

Compiles cleanly with zero warnings:

```bash
# MinGW / GCC / Clang
g++ -std=c++20 -Wall -Wextra -pedantic \
    cpp/CO3_CO4/InventoryRecord.cpp \
    cpp/CO3_CO4/QueueAlert.cpp \
    cpp/CO3_CO4/FEFOPriorityQueue.cpp \
    cpp/CO3_CO4/DispatchStack.cpp \
    cpp/CO3_CO4/SearchInventory.cpp \
    cpp/CO3_CO4/SortInventory.cpp \
    cpp/CO3_CO4/ColdFlow_CO3_CO4.cpp \
    -o coldflow_co3_co4

# Run demo
./coldflow_co3_co4
```

### Features Demonstrated

1. **FIFO Alert Queue:** Enqueue and dequeue of warehouse emergency alerts.
2. **FEFO Priority Queue:** Earliest-expiry-first batch dispatching.
3. **Custom Dispatch Stack (LIFO):** Pushes dispatched batches to history stack and executes `undoLast(inventory)` to restore batches back into stock.
4. **Linear Search:** O(n) scan across inventory items.
5. **Binary Search:** O(log n) search on product-sorted array.
6. **Multi-Key Sorting:** Sorting inventory by expiry date and by quantity.

---

## 2. Compilation & Execution: CO5 Hash Table Demo

```bash
# MinGW / GCC / Clang
g++ -std=c++20 -Wall -Wextra -pedantic \
    cpp/CO3_CO4/InventoryRecord.cpp \
    cpp/CO3_CO4/CO5_HashTable_Inventory.cpp \
    -o inventory_hash_demo

# Run demo
./inventory_hash_demo
```

### Features Demonstrated

1. **Polynomial Rolling Hash:** Modulo hash function $h = (\sum c_i \times 31^{k-1-i}) \pmod N$.
2. **Separate Chaining Collision Resolution:** Linked bucket chains handling duplicate hash slots.
3. **O(1) Average Lookup:** Instant search by `batchId` and by `productId`.
4. **Load Factor ($\alpha$) Display:** Computes $\alpha = n / N$ and automatically triggers rehashing when $\alpha > 0.75$.
5. **Interactive Menu-Driven Console:** Insert, search, delete, and view bucket layouts.

---

## Time & Space Complexities

| Data Structure / Algorithm | Operation | Average Time | Worst Case Time | Space |
| ---------------------------- | ----------- | -------------- | ----------------- | ------- |
| `AlertQueue` (FIFO) | Enqueue / Dequeue | $O(1)$ | $O(1)$ | $O(n)$ |
| `FEFOPriorityQueue` (Min-Heap) | Push / Pop | $O(\log n)$ | $O(\log n)$ | $O(n)$ |
| `DispatchStack` (Linked LIFO) | Push / Pop / Undo | $O(1)$ | $O(1)$ | $O(n)$ |
| Linear Search | Search | $O(n)$ | $O(n)$ | $O(1)$ |
| Binary Search | Search (Sorted) | $O(\log n)$ | $O(\log n)$ | $O(1)$ |
| Quick/Intro Sort | Sort by Expiry/Qty | $O(n \log n)$ | $O(n \log n)$ | $O(\log n)$ |
| `InventoryHashTable` | Search / Insert / Delete | $O(1)$ | $O(n)$ | $O(n)$ |
