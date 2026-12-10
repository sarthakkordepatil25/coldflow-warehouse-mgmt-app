package coldflow;

import java.io.File;
import java.nio.file.Files;
import java.util.*;

/**
 * Centralized environment and .env configuration loader for ColdFlow.
 * Never embeds database passwords or private secrets in source code.
 */
public final class ConfigManager {

    private static final Map<String, String> DOTENV_CACHE = loadDotEnv();

    private ConfigManager() {}

    public static boolean isProductionMode() {
        String env = System.getenv("COLDFLOW_PRODUCTION");
        if ("true".equalsIgnoreCase(env)) {
            return true;
        }
        String prop = System.getProperty("COLDFLOW_PRODUCTION");
        return "true".equalsIgnoreCase(prop);
    }

    private static Map<String, String> loadDotEnv() {
        // In production mode (e.g., Render/Docker), rely strictly on OS environment variables.
        if (isProductionMode()) {
            return Map.of();
        }
        Map<String, String> map = new LinkedHashMap<>();
        File[] candidates = {
                new File(".env"),
                new File("../.env"),
                new File("ColdFlow-Digital-Twin-main/.env"),
                new File(System.getProperty("user.dir", "."), ".env")
        };
        for (File envFile : candidates) {
            try {
                if (envFile.exists() && envFile.isFile()) {
                    List<String> lines = Files.readAllLines(envFile.toPath());
                    for (String rawLine : lines) {
                        String line = rawLine.trim();
                        if (line.isEmpty() || line.startsWith("#")) continue;
                        int eq = line.indexOf('=');
                        if (eq <= 0) continue;
                        String key = line.substring(0, eq).trim();
                        String val = line.substring(eq + 1).trim();
                        if ((val.startsWith("\"") && val.endsWith("\"") && val.length() >= 2)
                                || (val.startsWith("'") && val.endsWith("'") && val.length() >= 2)) {
                            val = val.substring(1, val.length() - 1);
                        }
                        map.putIfAbsent(key, val);
                    }
                    break;
                }
            } catch (Exception ignored) {}
        }
        return Collections.unmodifiableMap(map);
    }

    public static String get(String key) {
        String envVal = System.getenv(key);
        if (envVal != null && !envVal.isBlank()) {
            return envVal.trim();
        }
        String propVal = System.getProperty(key);
        if (propVal != null && !propVal.isBlank()) {
            return propVal.trim();
        }
        String fileVal = DOTENV_CACHE.get(key);
        if (fileVal != null && !fileVal.isBlank()) {
            return fileVal.trim();
        }
        return null;
    }

    public static String get(String key, String defaultValue) {
        String val = get(key);
        return (val != null && !val.isBlank()) ? val : defaultValue;
    }

    public static boolean getBoolean(String key, boolean defaultValue) {
        String val = get(key);
        if (val == null) return defaultValue;
        return "true".equalsIgnoreCase(val) || "1".equals(val) || "yes".equalsIgnoreCase(val);
    }

    public static int getInt(String key, int defaultValue) {
        String val = get(key);
        if (val == null) return defaultValue;
        try {
            return Integer.parseInt(val);
        } catch (NumberFormatException ignored) {
            return defaultValue;
        }
    }

    public static double getDouble(String key, double defaultValue) {
        String val = get(key);
        if (val == null) return defaultValue;
        try {
            return Double.parseDouble(val);
        } catch (NumberFormatException ignored) {
            return defaultValue;
        }
    }

    public static List<String> getList(String key) {
        String val = get(key);
        if (val == null || val.isBlank()) return List.of();
        List<String> items = new ArrayList<>();
        for (String part : val.split(",")) {
            String trimmed = part.trim();
            if (!trimmed.isEmpty()) items.add(trimmed);
        }
        return items;
    }
}
