// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Organization & Architecture (COA) | Course Outcome: CO4
// File    : COA_CO4_Control_Pipeline.cpp
// Purpose : 5-stage instruction pipeline simulator with forwarding & control signals
// =============================================================================
// COA_CO4_Control_Pipeline.cpp
// ColdFlow Architecture & Organization CO4: Control Unit & 5-Stage Instruction Pipelining
// Simulates the classic MIPS/RISC-style 5-Stage Pipeline (IF, ID, EX, MEM, WB)
// executing the ColdFlow cooling control instruction sequence:
//   I1: MOV RCX, RBX      ; RCX = Current Temperature (RBX)
//   I2: SUB RCX, RAX      ; RCX = Current Temp (RCX) - Target Temp (RAX) -> Error
//   I3: CMP RCX, 20       ; Compare Error (RCX) with 20 (2.0 C Cooling Threshold)
//   I4: JG  COOLING_ON    ; Conditional branch if Error > 20
//   I5: MOV RDX, 1        ; Branch Target / Fallthrough action
//
// Features:
// - Cycle-by-cycle pipeline timing table
// - RAW (Read-After-Write) Data Hazard detection with Forwarding vs Stalls
// - Branch Control Hazard detection (branch taken flush)
// - Hardwired Control Signals: RegWrite, ALUSrc, ALUOp, Branch, MemRead, MemWrite
// - Microprogrammed Control Signals: Control Memory Address (CAR) & Micro-word bit fields

#include <iostream>
#include <iomanip>
#include <vector>
#include <string>

namespace coldflow_coa {

enum class OpCode { MOV, SUB, CMP, JG, NOP, FLUSH };

struct Instruction {
    int id;
    OpCode op;
    std::string text;
    int destReg;       // -1 if none; 0=RAX, 1=RBX, 2=RCX, 3=RDX
    int srcReg1;       // -1 if none
    int srcReg2;       // -1 if none
    int immVal;        // immediate constant
    bool isBranch;
    bool branchTaken;
};

struct HardwiredSignals {
    bool regWrite;
    bool aluSrc;      // 0: register, 1: immediate
    std::string aluOp; // "ADD", "SUB", "CMP", "PASS"
    bool branch;
    bool memRead;
    bool memWrite;
};

struct MicroprogrammedSignals {
    std::string carAddr;      // Control Address Register (Hex ROM offset)
    std::string microWord;    // 16-bit Micro-Instruction Word format
    std::string nextAddress;  // Next micro-instruction sequencing (SEQ/JUMP/DISP)
};

HardwiredSignals getHardwiredSignals(OpCode op) {
    HardwiredSignals sig = {false, false, "PASS", false, false, false};
    switch (op) {
        case OpCode::MOV:
            sig.regWrite = true;
            sig.aluSrc = false;
            sig.aluOp = "PASS_B";
            break;
        case OpCode::SUB:
            sig.regWrite = true;
            sig.aluSrc = false;
            sig.aluOp = "SUB_A_B";
            break;
        case OpCode::CMP:
            sig.regWrite = false;
            sig.aluSrc = true;
            sig.aluOp = "CMP_A_IMM";
            break;
        case OpCode::JG:
            sig.regWrite = false;
            sig.aluSrc = false;
            sig.aluOp = "CHECK_FLAG";
            sig.branch = true;
            break;
        default:
            sig.aluOp = "NOP";
            break;
    }
    return sig;
}

MicroprogrammedSignals getMicroprogrammedSignals(OpCode op) {
    MicroprogrammedSignals ms;
    switch (op) {
        case OpCode::MOV:
            ms.carAddr = "0x04";
            ms.microWord = "[001|0|010|00|SEQ]"; // ALU=PASS_B, ALUSrc=0, Dest=RCX, Branch=0, Next=SEQ
            ms.nextAddress = "0x05";
            break;
        case OpCode::SUB:
            ms.carAddr = "0x08";
            ms.microWord = "[010|0|010|00|SEQ]"; // ALU=SUB, ALUSrc=0, Dest=RCX, Branch=0, Next=SEQ
            ms.nextAddress = "0x09";
            break;
        case OpCode::CMP:
            ms.carAddr = "0x0C";
            ms.microWord = "[011|1|000|00|SEQ]"; // ALU=CMP, ALUSrc=1(Imm), Dest=None, Next=SEQ
            ms.nextAddress = "0x0D";
            break;
        case OpCode::JG:
            ms.carAddr = "0x10";
            ms.microWord = "[000|0|000|01|BR_COND]"; // ALU=NOP, Branch=1, Condition=JG, Next=DISPATCH
            ms.nextAddress = "0x20 (COOLING_ON)";
            break;
        default:
            ms.carAddr = "0x00";
            ms.microWord = "[000|0|000|00|FETCH]";
            ms.nextAddress = "0x01";
            break;
    }
    return ms;
}

std::vector<Instruction> getSampleSequence() {
    return {
        {1, OpCode::MOV, "MOV RCX, RBX",   2, 1, -1,  0, false, false},
        {2, OpCode::SUB, "SUB RCX, RAX",   2, 2,  0,  0, false, false},
        {3, OpCode::CMP, "CMP RCX, 20",   -1, 2, -1, 20, false, false},
        {4, OpCode::JG,  "JG COOLING_ON", -1, -1, -1,  0,  true,  true},
        {5, OpCode::MOV, "COOLING_ON",     3, -1, -1,  1, false, false}
    };
}

void printDivider(char ch = '-', int length = 132) {
    std::cout << std::string(length, ch) << "\n";
}

void simulatePipeline(bool enableForwarding) {
    std::vector<Instruction> program = getSampleSequence();
    const int maxCycles = 12;

    std::string ifStage = "-", idStage = "-", exStage = "-", memStage = "-", wbStage = "-";
    OpCode exOp = OpCode::NOP;
    int pc = 0;
    int programSize = static_cast<int>(program.size());

    printDivider('=');
    std::cout << " PIPELINE MODE: " << (enableForwarding ? "HARDWARE DATA FORWARDING (ENABLED)" : "STALL / INTERLOCK ONLY (NO FORWARDING)") << "\n";
    printDivider('=');
    std::cout << std::left << std::setw(6)  << "Cycle"
              << std::setw(18) << "IF (Fetch)"
              << std::setw(18) << "ID (Decode)"
              << std::setw(18) << "EX (Execute)"
              << std::setw(18) << "MEM (Memory)"
              << std::setw(18) << "WB (WriteBack)"
              << " | "
              << "Control Signals (RegWrite,ALUSrc,ALUOp,Branch,MemR,MemW)\n";
    printDivider('-');

    // Pipeline tracking variables
    int lastIdDestReg = -1;
    int lastExDestReg = -1;
    int lastMemDestReg = -1;

    for (int cycle = 1; cycle <= maxCycles; ++cycle) {
        // Shift pipeline stages backwards
        wbStage = memStage;
        memStage = exStage;
        exStage = idStage;

        bool stall = false;
        std::string hazardNote = "";

        // Hazard Detection in ID stage:
        // Current instruction in ID stage
        int currentIdSrc1 = -1;
        int currentIdSrc2 = -1;
        for (const auto& ins : program) {
            if (ins.text == idStage) {
                currentIdSrc1 = ins.srcReg1;
                currentIdSrc2 = ins.srcReg2;
                break;
            }
        }

        // Check RAW Hazard between ID and EX
        if (!enableForwarding) {
            if (lastExDestReg != -1 && (currentIdSrc1 == lastExDestReg || currentIdSrc2 == lastExDestReg)) {
                stall = true;
                hazardNote = "[STALL: RAW Hazard on Reg " + std::to_string(lastExDestReg) + "]";
            }
            if (lastMemDestReg != -1 && (currentIdSrc1 == lastMemDestReg || currentIdSrc2 == lastMemDestReg)) {
                stall = true;
                hazardNote = "[STALL: RAW Hazard on Reg " + std::to_string(lastMemDestReg) + "]";
            }
        } else {
            // Forwarding resolves EX/MEM -> EX and MEM/WB -> EX without stall!
            if (lastExDestReg != -1 && (currentIdSrc1 == lastExDestReg || currentIdSrc2 == lastExDestReg)) {
                hazardNote = "[FWD: EX->EX on Reg " + std::to_string(lastExDestReg) + "]";
            }
        }

        // Branch hazard check
        if (exStage.find("JG") != std::string::npos) {
            hazardNote += " [BRANCH TAKEN: Flushing IF/ID]";
            idStage = "[FLUSH]";
            ifStage = program[4].text;
            pc = 5;
        }

        if (stall) {
            exStage = "[BUBBLE]";
            exOp = OpCode::NOP;
            // Freeze PC and IF/ID
        } else {
            idStage = ifStage;
            if (pc < programSize) {
                ifStage = program[pc].text;
                ++pc;
            } else {
                ifStage = "-";
            }
        }

        // Determine active Op in EX stage for control signals
        exOp = OpCode::NOP;
        lastExDestReg = -1;
        for (const auto& ins : program) {
            if (ins.text == exStage) {
                exOp = ins.op;
                lastExDestReg = ins.destReg;
                break;
            }
        }

        // Update destinations
        lastMemDestReg = lastIdDestReg;
        lastIdDestReg = lastExDestReg;

        // Print row
        HardwiredSignals sig = getHardwiredSignals(exOp);
        std::cout << std::left << std::setw(6)  << cycle
                  << std::setw(18) << (ifStage.empty() ? "-" : ifStage)
                  << std::setw(18) << (idStage.empty() ? "-" : idStage)
                  << std::setw(18) << (exStage.empty() ? "-" : exStage)
                  << std::setw(18) << (memStage.empty() ? "-" : memStage)
                  << std::setw(18) << (wbStage.empty() ? "-" : wbStage)
                  << " | "
                  << "RW=" << sig.regWrite << " "
                  << "Src=" << sig.aluSrc << " "
                  << "Op=" << std::setw(11) << sig.aluOp << " "
                  << "Br=" << sig.branch << " "
                  << "MR=" << sig.memRead << " "
                  << "MW=" << sig.memWrite << " "
                  << hazardNote << "\n";

        // Stop if pipeline empty and program finished
        if (pc >= programSize && ifStage == "-" && idStage == "-" && exStage == "-" && memStage == "-" && wbStage == "-") {
            break;
        }
    }
}

void printControlUnitComparison() {
    printDivider('=');
    std::cout << " HARDWIRED VS MICROPROGRAMMED CONTROL UNIT ARCHITECTURE COMPARISON\n";
    printDivider('=');

    std::cout << "\n1. HARDWIRED CONTROL UNIT:\n";
    std::cout << "   - Circuitry: Combinational logic (Decoders, Logic Gates, Flip-Flops, PLA/PAL)\n";
    std::cout << "   - Speed: Extremely fast (single-cycle signal generation <= 1-2 ns)\n";
    std::cout << "   - Flexibility: Hard to modify; microarchitecture changes require silicon re-layout\n";
    std::cout << "   - Control Vector Table:\n";
    std::cout << "     +-------------------+----------+--------+-------------+--------+---------+----------+\n";
    std::cout << "     | Instruction       | RegWrite | ALUSrc | ALUOp       | Branch | MemRead | MemWrite |\n";
    std::cout << "     +-------------------+----------+--------+-------------+--------+---------+----------+\n";
    std::cout << "     | MOV RCX, RBX      |    1     |   0    | PASS_B      |   0    |    0    |    0     |\n";
    std::cout << "     | SUB RCX, RAX      |    1     |   0    | SUB_A_B     |   0    |    0    |    0     |\n";
    std::cout << "     | CMP RCX, 20       |    0     |   1    | CMP_A_IMM   |   0    |    0    |    0     |\n";
    std::cout << "     | JG  COOLING_ON    |    0     |   0    | CHECK_FLAG  |   1    |    0    |    0     |\n";
    std::cout << "     +-------------------+----------+--------+-------------+--------+---------+----------+\n";

    std::cout << "\n2. MICROPROGRAMMED CONTROL UNIT:\n";
    std::cout << "   - Circuitry: Control Address Register (CAR), Control ROM, Micro-instruction Register (MIR)\n";
    std::cout << "   - Speed: Slower due to Control Memory (ROM) read access latency per clock cycle\n";
    std::cout << "   - Flexibility: Highly flexible; opcode behavior can be upgraded via firmware/microcode\n";
    std::cout << "   - Micro-Instruction Word Format [16-bit]:\n";
    std::cout << "     [ALU_OP (3-bit) | ALUSRC (1-bit) | DEST_REG (3-bit) | BRANCH (2-bit) | NEXT_ADDR (7-bit)]\n";
    std::cout << "     +-------------------+----------+--------------------------+-------------------------+\n";
    std::cout << "     | Instruction       | CAR Addr | Micro-Word Pattern       | Micro-Sequencing (Next) |\n";
    std::cout << "     +-------------------+----------+--------------------------+-------------------------+\n";
    std::cout << "     | MOV RCX, RBX      |   0x04   | [001 | 0 | 010 | 00]     | CAR+1 (0x05)            |\n";
    std::cout << "     | SUB RCX, RAX      |   0x08   | [010 | 0 | 010 | 00]     | CAR+1 (0x09)            |\n";
    std::cout << "     | CMP RCX, 20       |   0x0C   | [011 | 1 | 000 | 00]     | CAR+1 (0x0D)            |\n";
    std::cout << "     | JG  COOLING_ON    |   0x10   | [000 | 0 | 000 | 01]     | If (ZF=0 & SF=OF) ->0x20|\n";
    std::cout << "     +-------------------+----------+--------------------------+-------------------------+\n";
}

}  // namespace coldflow_coa

int main() {
    std::cout << "========================================================================================\n";
    std::cout << " ColdFlow COA CO4: 5-Stage Instruction Pipeline & Control Unit Simulation\n";
    std::cout << " Sequence: MOV RCX,RBX -> SUB RCX,RAX -> CMP RCX,20 -> JG COOLING_ON\n";
    std::cout << "========================================================================================\n\n";

    // 1. Run simulation WITH forwarding
    coldflow_coa::simulatePipeline(true);
    std::cout << "\n";

    // 2. Run simulation WITHOUT forwarding (demonstrates RAW hazard stalls)
    coldflow_coa::simulatePipeline(false);
    std::cout << "\n";

    // 3. Print Hardwired vs Microprogrammed control signals
    coldflow_coa::printControlUnitComparison();

    return 0;
}
