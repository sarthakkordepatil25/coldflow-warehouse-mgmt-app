// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Object-Oriented Programming (Java) | Course Outcome: CO1
// File    : StorageZone.java
// Purpose : Abstract base class for polymorphic cold-storage zones & telemetry
// =============================================================================
package coldflow;

import coldflow.database.TemperatureRepository;
import java.sql.SQLException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public abstract class StorageZone {

    protected final String zoneName;
    protected final double targetTemperature;
    protected final RegisterBank registers;
    protected final CoolingALU coolingALU;
    protected final CircularBuffer telemetryBuffer;
    private long totalCycles = 0;
    private long compressorOnCycles = 0;

    // One shared background worker keeps JDBC operations off the Swing UI thread
    // and preserves the order in which zone readings are submitted.
    private static final ExecutorService DATABASE_WRITER =
            Executors.newSingleThreadExecutor(runnable -> {
                Thread thread = new Thread(runnable, "ColdFlow-Temperature-DB");
                thread.setDaemon(true);
                return thread;
            });

    private static final TemperatureRepository TEMPERATURE_REPOSITORY =
            new TemperatureRepository();

    public StorageZone(String zoneName, double targetTemperature) {

        this.zoneName = zoneName;
        this.targetTemperature = targetTemperature;

        // COA register bank
        registers = new RegisterBank(targetTemperature);

        // Cooling controller
        coolingALU = new CoolingALU(registers);

        // Store latest 20 sensor readings
        telemetryBuffer = new CircularBuffer(20);
    }

    // Run one temperature-control cycle
    public synchronized void runCycle() {

        // Run the normal Java cooling simulation
        coolingALU.executeCycle();
        totalCycles++;
        if (registers.isCompressorOn()) {
            compressorOnCycles++;
        }

        double temperature = registers.getR1();

        // Send Java temperature data to C++
        CppBridge.sendTemperature(temperature, targetTemperature);

        // Run the C++ processing engine
        boolean cppSuccess = CppBridge.runCppEngine();

        String cppError = "0.00";
        String cppCooling = "OFF";

        if (cppSuccess) {
            String[] result = CppBridge.readCppResult();
            cppError = result[0];
            cppCooling = result[1];
        }

        // Simulated humidity
        double humidity = 60.0 + Math.random() * 15.0;

        TemperatureReading reading =
                new TemperatureReading(temperature, humidity);

        telemetryBuffer.add(reading);

        // Persist each reading asynchronously so database latency does not
        // block the Swing dashboard's monitoring timer.
        saveReadingToDatabase(reading);
    }

    private static volatile boolean dbOfflineNotified = false;

    private void saveReadingToDatabase(TemperatureReading reading) {
        if (coldflow.database.DatabaseManager.isCircuitBreakerOpen()) {
            return;
        }
        try {
            DATABASE_WRITER.submit(() -> {
                try {
                    TEMPERATURE_REPOSITORY.saveReading(zoneName, reading);
                    dbOfflineNotified = false;
                } catch (SQLException ex) {
                    if (!dbOfflineNotified) {
                        System.err.println("[Supabase] Notice: Database unreachable. Operating in in-memory mode.");
                        dbOfflineNotified = true;
                    }
                }
            });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {
        }
    }

    // Each storage zone must define its own temperature safety condition.
    public abstract boolean isTemperatureSafe();

    public String getZoneName() {
        return zoneName;
    }

    public double getTargetTemperature() {
        return targetTemperature;
    }

    public double getCurrentTemperature() {
        return registers.getR1();
    }

    public boolean isCompressorOn() {
        return registers.isCompressorOn();
    }

    public String getStatus() {
        double error = Math.abs(registers.getR1() - targetTemperature);
        if (error <= 2.0) {
            return "NORMAL";
        } else if (error <= 5.0) {
            return "WARNING";
        } else {
            return "CRITICAL";
        }
    }

    public synchronized double getCompressorDutyCyclePercent() {
        if (totalCycles == 0) {
            return registers.isCompressorOn() ? 100.0 : 0.0;
        }
        return Math.round((compressorOnCycles * 1000.0) / totalCycles) / 10.0;
    }

    public RegisterBank getRegisters() {
        return registers;
    }

    public CircularBuffer getTelemetryBuffer() {
        return telemetryBuffer;
    }

    /**
     * Injects an external thermal disturbance (e.g., loading bay door opened).
     * Spikes current temperature and forces cooling compressor ON.
     */
    public synchronized void injectThermalDisturbance(double deltaTemp) {
        double newTemp = registers.getR1() + deltaTemp;
        registers.setR1(newTemp);
        registers.setR2(newTemp - targetTemperature);
        registers.setCompressor(true);
        TemperatureReading reading = new TemperatureReading(newTemp, 85.0);
        telemetryBuffer.add(reading);
        saveReadingToDatabase(reading);
        SystemLogger.log("WARNING", "ZONE",
                String.format("Thermal disturbance injected in %s: +%.1f°C -> Current: %.2f°C | Compressor FORCED ON",
                        zoneName, deltaTemp, newTemp));
    }
}
