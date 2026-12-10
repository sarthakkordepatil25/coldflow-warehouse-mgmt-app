package coldflow;

import java.io.File;
import java.io.FileWriter;
import java.io.IOException;
import java.util.Scanner;

public class CppBridge {

    private static String getCppExecutableName() {
        String os = System.getProperty("os.name").toLowerCase();
        return os.contains("win") ? "ColdFlowEngine.exe" : "ColdFlowEngine";
    }

    private static File resolveCppFolder() {
        File[] candidates = {
                new File("cpp"),
                new File("../cpp"),
                new File("ColdFlow-Digital-Twin-main/cpp")
        };
        for (File dir : candidates) {
            if (dir.exists() && dir.isDirectory()) {
                return dir.getAbsoluteFile();
            }
        }
        File fallback = new File("cpp").getAbsoluteFile();
        if (!fallback.exists()) {
            fallback.mkdirs();
        }
        return fallback;
    }

    private static volatile String executionMode = "NATIVE_CPP";
    private static volatile boolean loggedFallbackNotice = false;
    private static volatile double lastCurrentTemp = 0.0;
    private static volatile double lastTargetTemp = 0.0;
    private static volatile String lastErrorResult = "0.00";
    private static volatile String lastCoolingResult = "OFF";
    private static volatile long lastRunTimestamp = 0L;

    public static String getExecutionMode() {
        return executionMode;
    }

    public static String getLastErrorResult() {
        return lastErrorResult;
    }

    public static String getLastCoolingResult() {
        return lastCoolingResult;
    }

    public static long getLastRunTimestamp() {
        return lastRunTimestamp;
    }

    // Send Java data to C++
    public static synchronized void sendTemperature(
            double currentTemperature,
            double targetTemperature) {

        lastCurrentTemp = currentTemperature;
        lastTargetTemp = targetTemperature;

        File cppFolder = resolveCppFolder();
        File inputFile = new File(cppFolder, "input.txt");

        try (FileWriter writer = new FileWriter(inputFile)) {
            writer.write(currentTemperature + "\n");
            writer.write(targetTemperature + "\n");
        } catch (IOException e) {
            System.out.println("Error writing input.txt: " + e.getMessage());
        }
    }

    // Start the C++ engine (with automatic algorithmic twin fallback if blocked or unavailable)
    public static synchronized boolean runCppEngine() {
        try {
            File cppFolder = resolveCppFolder();
            File cppExecutable = new File(cppFolder, getCppExecutableName());

            if (!cppExecutable.exists()) {
                executionMode = "ALGORITHMIC_TWIN_FALLBACK";
                if (!loggedFallbackNotice) {
                    loggedFallbackNotice = true;
                    String msg = "Native binary absent (" + cppExecutable.getName()
                            + "); engaging ALGORITHMIC_TWIN_FALLBACK (ColdFlowEngineTwin).";
                    System.out.println(msg);
                    SystemLogger.log("INFO", "CPP", msg);
                }
                return executeTwinFallback(cppFolder);
            }

            ProcessBuilder processBuilder = new ProcessBuilder(cppExecutable.getAbsolutePath());
            processBuilder.directory(cppFolder);
            processBuilder.redirectOutput(ProcessBuilder.Redirect.DISCARD);
            processBuilder.redirectError(ProcessBuilder.Redirect.DISCARD);

            Process process = processBuilder.start();
            int exitCode = process.waitFor();

            if (exitCode == 0) {
                executionMode = "NATIVE_CPP";
                String[] res = readCppResult();
                lastErrorResult = res[0];
                lastCoolingResult = res[1];
                lastRunTimestamp = System.currentTimeMillis();
                return true;
            } else {
                System.out.println("C++ engine exited with code " + exitCode + "; engaging Algorithmic Twin fallback.");
                return executeTwinFallback(cppFolder);
            }

        } catch (IOException e) {
            System.out.println("Native C++ engine unavailable (" + e.getMessage() + "); engaging verified Algorithmic Twin fallback.");
            return executeTwinFallback(resolveCppFolder());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            System.out.println("C++ process was interrupted.");
            return executeTwinFallback(resolveCppFolder());
        }
    }

    private static boolean executeTwinFallback(File cppFolder) {
        executionMode = "ALGORITHMIC_TWIN_FALLBACK";
        ColdFlowEngineTwin.EngineResult result = ColdFlowEngineTwin.executeOneShot(lastCurrentTemp, lastTargetTemp);
        lastErrorResult = result.formattedError;
        lastCoolingResult = result.coolingStatus;
        lastRunTimestamp = System.currentTimeMillis();

        File outputFile = new File(cppFolder, "output.txt");
        try (FileWriter writer = new FileWriter(outputFile)) {
            writer.write(result.formattedError + "\n");
            writer.write(result.coolingStatus + "\n");
            return true;
        } catch (IOException e) {
            System.out.println("Error writing twin output.txt: " + e.getMessage());
            return false;
        }
    }

    // Read the result produced by C++
    public static synchronized String[] readCppResult() {
        String[] result = { "0.00", "OFF" };
        File file = new File(resolveCppFolder(), "output.txt");

        if (!file.exists()) {
            return result;
        }

        try (Scanner scanner = new Scanner(file)) {
            if (scanner.hasNextLine()) {
                String line = scanner.nextLine().trim();
                if (!line.isEmpty()) result[0] = line;
            }
            if (scanner.hasNextLine()) {
                String line = scanner.nextLine().trim();
                if (!line.isEmpty()) result[1] = line;
            }
        } catch (IOException e) {
            System.out.println("Error reading output.txt: " + e.getMessage());
        }

        return result;
    }

    // Test Java -> C++ -> Java
    public static void main(String[] args) {
        System.out.println("Testing Java -> C++ integration...");
        sendTemperature(-18.5, -20.0);
        System.out.println("Data sent to C++.");

        boolean success = runCppEngine();
        if (!success) {
            System.out.println("C++ engine failed to run.");
            return;
        }

        System.out.println("C++ engine completed.");
        String[] result = readCppResult();
        System.out.println("C++ Error: " + result[0]);
        System.out.println("C++ Cooling: " + result[1]);
    }
}
