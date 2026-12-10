# ColdFlow Warehouse Management — Course Outcome (CO1–CO6) Evaluation Index

This directory (`Academic_CO_Structure/`) organizes every source artifact by **Course Outcome (CO1–CO6)** and **Subject** for academic evaluation, while keeping the live unified production application (`Java/`, `web/twin/`, `cpp/`, `run-mac.sh`, `Run-ColdFlow.ps1`, `Run-ColdFlow.bat`) intact.

---

## Master CO1–CO6 Mapping Table

| CO | Subject | Topic / Implementation | File Path(s) |
| :--- | :--- | :--- | :--- |
| **CO1** | **DSA** | Circular Array Telemetry Engine | `CO1/cpp/ColdFlowEngine.cpp` |
| **CO1** | **COA** | 80386 Register Architecture & Memory Map | `CO1/coa/coldflow_80386.asm`, `CO1/coa/README.md` |
| **CO1** | **CG** | OpenGL Primitives & Warehouse Geometry | `CO1/cg/ColdFlowOpenGL.cpp` |
| **CO1** | **Java OOP** | Domain Modeling & Polymorphic Zones | `CO1/java/Batch.java`, `StorageZone.java`, `FreezerZone.java`, `ChillerZone.java`, `AmbientZone.java` |
| **CO2** | **DSA** | Singly, Doubly & Circular Linked Lists | `CO2/cpp/CO2_SinglyLinkedList_Batch.cpp`, `CO2_DoublyLinkedList_Inventory.cpp`, `CO2_CircularLinkedList_Zone.cpp`, `CO2_Integration.cpp` |
| **CO2** | **COA** | 80386 Assembly Comparator & Flags | `CO2/coa/coldflow_80386.asm` |
| **CO2** | **CG** | 3D Geometric Transformations | `CO2/cg/CO2_Transformations.cpp` |
| **CO2** | **Java OOP** | Modularity, Ring Buffer, IPC & JDBC | `CO2/java/CircularBuffer.java`, `CppBridge.java`, `DatabaseManager.java`, `BatchRepository.java` |
| **CO3** | **DSA** | LIFO Stack, FIFO Alert Queue & FEFO Heap | `CO3/cpp/DispatchStack.h/.cpp`, `QueueAlert.h/.cpp`, `FEFOPriorityQueue.h/.cpp`, `InventoryRecord.h/.cpp` |
| **CO3** | **COA** | 64-Bit Arithmetic & Shift-Add Multiply/Divide | `CO3/coa/COA CO3.asm` |
| **CO3** | **CG** | 3D Hierarchical Objects & Racks | `CO3/cg/CO3_3DObjects.cpp` |
| **CO3** | **Java OOP** | Thread-Safe FEFO Min-Heap & Anomaly Detection | `CO3/java/FEFOHeap.java`, `InventoryManager.java`, `SensorAnomalyDetector.java` |
| **CO4** | **DSA** | Linear `O(n)` vs Binary `O(log n)` Search & Multi-Key Sort | `CO4/cpp/SearchInventory.h/.cpp`, `SortInventory.h/.cpp`, `ColdFlow_CO3_CO4.cpp` |
| **CO4** | **COA** | 5-Stage Pipeline, Forwarding & Control Signals | `CO4/coa/COA_CO4_Control_Pipeline.cpp`, `COA_CO4_README.md` |
| **CO4** | **CG** | Perspective & Orthographic Top/Front/3D Views | `CO4/cg/CO4_Projections.cpp`, `CO4/cg/warehouse3D.js` |
| **CO4** | **Java OOP** | Hysteresis ALU, Algorithmic Twin & Swing UI | `CO4/java/CoolingALU.java`, `ColdFlowEngineTwin.java`, `Dashboard.java` |
| **CO5** | **DSA** | Polynomial Rolling Hash Table & Chaining | `CO5/cpp/CO5_HashTable_Inventory.cpp` |
| **CO5** | **CG** | Cohen-Sutherland 2D Floor-Plan Clipping | `CO5/cg/CO5_CohenSutherland_Clipping.cpp`, `CO5/cg/warehouse3D.js` |
| **CO6** | **CG** | Procedural Textures, PBR Lighting, LEDs & Heatmaps | `CO6/cg/CO6_Textures_Lighting.cpp`, `CO6/cg/warehouse3D.js` |

---

## Compile & Run Commands

### 1. Unified Full-Stack Application (Java 21 + Three.js + C++20)

- **macOS / Linux:**

  ```bash
  ./run-mac.sh
  ```

- **Windows:**

  ```powershell
  .\Run-ColdFlow.ps1
  # or double-click Run-ColdFlow.bat
  ```

### 2. Standalone C++20 Modules (`g++ -std=c++20 -Wall -Wextra -pedantic`)

- **CO1 Circular Array Engine:**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic Academic_CO_Structure/CO1/cpp/ColdFlowEngine.cpp -o /tmp/co1_engine && /tmp/co1_engine
  ```

- **CO2 Linked Lists Integration:**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic Academic_CO_Structure/CO2/cpp/CO2_Integration.cpp -o /tmp/co2_lists && /tmp/co2_lists
  ```

- **CO3 & CO4 Stack, Queues, Search & Sort Driver:**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic \
    -IAcademic_CO_Structure/CO3/cpp -IAcademic_CO_Structure/CO4/cpp \
    Academic_CO_Structure/CO4/cpp/ColdFlow_CO3_CO4.cpp \
    Academic_CO_Structure/CO4/cpp/InventoryRecord.cpp \
    Academic_CO_Structure/CO3/cpp/DispatchStack.cpp \
    Academic_CO_Structure/CO3/cpp/FEFOPriorityQueue.cpp \
    Academic_CO_Structure/CO3/cpp/QueueAlert.cpp \
    Academic_CO_Structure/CO4/cpp/SearchInventory.cpp \
    Academic_CO_Structure/CO4/cpp/SortInventory.cpp \
    -o /tmp/co3_co4_dsa && /tmp/co3_co4_dsa
  ```

- **CO4 COA 5-Stage Pipeline Simulator:**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic Academic_CO_Structure/CO4/coa/COA_CO4_Control_Pipeline.cpp -o /tmp/coa_co4_pipeline && /tmp/coa_co4_pipeline
  ```

- **CO5 Custom Hash Table:**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic Academic_CO_Structure/CO5/cpp/CO5_HashTable_Inventory.cpp -o /tmp/co5_hash && /tmp/co5_hash
  ```

- **Computer Graphics OpenGL/GLUT Modules (macOS):**

  ```bash
  g++ -std=c++20 -Wall -Wextra -pedantic -Wno-deprecated-declarations Academic_CO_Structure/CO2/cg/CO2_Transformations.cpp -framework OpenGL -framework GLUT -o /tmp/cg_co2
  g++ -std=c++20 -Wall -Wextra -pedantic -Wno-deprecated-declarations Academic_CO_Structure/CO3/cg/CO3_3DObjects.cpp -framework OpenGL -framework GLUT -o /tmp/cg_co3
  g++ -std=c++20 -Wall -Wextra -pedantic -Wno-deprecated-declarations Academic_CO_Structure/CO4/cg/CO4_Projections.cpp -framework OpenGL -framework GLUT -o /tmp/cg_co4
  g++ -std=c++20 -Wall -Wextra -pedantic -Wno-deprecated-declarations Academic_CO_Structure/CO5/cg/CO5_CohenSutherland_Clipping.cpp -framework OpenGL -framework GLUT -o /tmp/cg_co5
  g++ -std=c++20 -Wall -Wextra -pedantic -Wno-deprecated-declarations Academic_CO_Structure/CO6/cg/CO6_Textures_Lighting.cpp -framework OpenGL -framework GLUT -o /tmp/cg_co6
  ```
