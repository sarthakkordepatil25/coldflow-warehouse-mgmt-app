package coldflow;

import coldflow.database.TemperatureRepository;
import java.sql.SQLException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public abstract class StorageZone {

    protected final String zoneName;
    protected volatile double targetTemperature;
    protected final RegisterBank registers;
    protected final CoolingALU coolingALU;
    protected final CircularBuffer telemetryBuffer;
    private long totalCycles = 0;
    private long compressorOnCycles = 0;
    private volatile long lastHardwareTelemetryMs = 0L;
    private volatile double lastHumidity = 65.0;
    private static final long HARDWARE_TELEMETRY_TTL_MS = 5 * 60 * 1000L;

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
        boolean simEnabled = ConfigManager.getBoolean("COLDFLOW_SIMULATION_ENABLED", true);
        boolean recentHardware = hasRecentHardwareTelemetry();

        if (!recentHardware && simEnabled) {
            // Run the normal Java cooling simulation
            coolingALU.executeCycle();
        } else {
            // Recompute error against target without fabricating temperature drift
            double current = registers.getR1();
            double error = Math.round((current - targetTemperature) * 100.0) / 100.0;
            registers.setR2(error);
            if (error > 2.0) registers.setCompressor(true);
            else if (error <= 0.5) registers.setCompressor(false);
            if (registers.isCompressorOn()) {
                registers.addEnergy(0.05);
            }
        }

        totalCycles++;
        if (registers.isCompressorOn()) {
            compressorOnCycles++;
        }

        double temperature = registers.getR1();

        // Send Java temperature data to C++
        CppBridge.sendTemperature(temperature, targetTemperature);

        // Run the C++ processing engine
        CppBridge.runCppEngine();

        double humidity = recentHardware ? lastHumidity : (60.0 + Math.random() * 15.0);
        lastHumidity = humidity;

        TemperatureReading reading = new TemperatureReading(temperature, humidity);
        telemetryBuffer.add(reading);

        // Persist each reading asynchronously so database latency does not block callers
        saveReadingToDatabase(reading);
    }

    /**
     * Applies an actual external IoT sensor reading to this storage zone.
     */
    public synchronized void applyHardwareReading(double temperature, double humidity) {
        lastHardwareTelemetryMs = System.currentTimeMillis();
        lastHumidity = humidity;
        double roundedTemp = Math.round(temperature * 100.0) / 100.0;
        double error = Math.round((roundedTemp - targetTemperature) * 100.0) / 100.0;
        registers.setR1(roundedTemp);
        registers.setR2(error);
        if (error > 2.0) {
            registers.setCompressor(true);
        } else if (error <= 0.5) {
            registers.setCompressor(false);
        }

        CppBridge.sendTemperature(roundedTemp, targetTemperature);
        CppBridge.runCppEngine();

        TemperatureReading reading = new TemperatureReading(roundedTemp, humidity);
        telemetryBuffer.add(reading);
        saveReadingToDatabase(reading);
    }

    public boolean hasRecentHardwareTelemetry() {
        return lastHardwareTelemetryMs > 0
                && (System.currentTimeMillis() - lastHardwareTelemetryMs) <= HARDWARE_TELEMETRY_TTL_MS;
    }

    public String getTelemetrySource() {
        return hasRecentHardwareTelemetry() ? "HARDWARE_SENSOR" : "DIGITAL_TWIN_SIMULATION";
    }

    public boolean isTelemetrySimulated() {
        return !hasRecentHardwareTelemetry();
    }

    public double getLastHumidity() {
        return Math.round(lastHumidity * 10.0) / 10.0;
    }

    private static volatile boolean dbOfflineNotified = false;

    private void saveReadingToDatabase(TemperatureReading reading) {
        if (coldflow.database.DatabaseManager.isCircuitBreakerOpen()
                || !coldflow.database.DatabaseManager.isConfigured()) {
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

    public synchronized void setTargetTemperature(double newTarget) {
        this.targetTemperature = Math.round(newTarget * 100.0) / 100.0;
        registers.setR0(this.targetTemperature);
        registers.setR2(Math.round((registers.getR1() - this.targetTemperature) * 100.0) / 100.0);
        SystemLogger.log("INFO", "ZONE", String.format("Zone %s target temperature updated to %.2f°C", zoneName, this.targetTemperature));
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
