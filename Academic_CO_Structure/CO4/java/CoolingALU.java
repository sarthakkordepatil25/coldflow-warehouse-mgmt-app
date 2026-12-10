// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Object-Oriented Programming (Java) | Course Outcome: CO4
// File    : CoolingALU.java
// Purpose : Deadband hysteresis cooling decision logic & energy accumulation
// =============================================================================
package coldflow;

public class CoolingALU {

    private final RegisterBank registers;

    // Precision cold-chain temperature deadband
    private final double deadband = 0.5;

    // Simulated cooling and warming rates
    private final double coolingRate = 0.35;
    private final double warmingRate = 0.12;

    public CoolingALU(RegisterBank registers) {
        this.registers = registers;
    }

    public void executeCycle() {
        synchronized (registers) {
            double target = registers.getR0();
            double current = registers.getR1();

            // ALU calculates initial temperature error
            double error = current - target;

            // Compressor hysteresis control
            if (error > deadband) {
                registers.setCompressor(true);
            } else if (error <= 0) {
                registers.setCompressor(false);
            }

            // Simulate temperature change
            if (registers.isCompressorOn()) {
                current -= coolingRate;
                registers.addEnergy(0.05);
            } else {
                current += warmingRate;
            }

            // Round cleanly and keep R2 synchronized with updated R1
            current = Math.round(current * 100.0) / 100.0;
            double updatedError = Math.round((current - target) * 100.0) / 100.0;
            registers.setR1(current);
            registers.setR2(updatedError);
        }
    }
}