package coldflow.database;

import coldflow.ConfigManager;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Central JDBC connection manager for the ColdFlow Supabase PostgreSQL database.
 *
 * Database credentials are read strictly from OS environment variables or local .env files
 * via ConfigManager so that no credentials are stored in source code or committed to VCS.
 */
public final class DatabaseManager {

    private static final String HOST_ENV = "COLDFLOW_DB_HOST";
    private static final String PORT_ENV = "COLDFLOW_DB_PORT";
    private static final String NAME_ENV = "COLDFLOW_DB_NAME";
    private static final String USER_ENV = "COLDFLOW_DB_USER";
    private static final String PASSWORD_ENV = "COLDFLOW_DB_PASSWORD";
    private static final String SSLMODE_ENV = "COLDFLOW_DB_SSLMODE";

    private DatabaseManager() {
        // Utility class; do not instantiate.
    }

    private static volatile boolean circuitBreakerOpen = false;
    private static volatile long lastFailureTime = 0;
    private static volatile boolean lastConnected = false;
    private static volatile String lastErrorMessage = null;
    private static final long COOLDOWN_MS = 60_000;

    public static boolean isConnected() {
        return lastConnected && !isCircuitBreakerOpen();
    }

    public static String getLastError() {
        return lastErrorMessage;
    }

    public static boolean isConfigured() {
        return ConfigManager.get(HOST_ENV) != null
                && ConfigManager.get(USER_ENV) != null
                && ConfigManager.get(PASSWORD_ENV) != null;
    }

    public static Map<String, Object> getSafeDiagnostics() {
        Map<String, Object> info = new LinkedHashMap<>();
        String host = ConfigManager.get(HOST_ENV, "");
        String port = ConfigManager.get(PORT_ENV, "5432");
        String db = ConfigManager.get(NAME_ENV, "postgres");
        info.put("configured", isConfigured());
        info.put("connected", isConnected());
        info.put("circuitBreakerOpen", isCircuitBreakerOpen());
        info.put("host", host.isEmpty() ? "unconfigured" : host);
        info.put("port", port);
        info.put("database", db);
        info.put("sslMode", ConfigManager.get(SSLMODE_ENV, "require"));
        return info;
    }

    public static boolean isCircuitBreakerOpen() {
        if (!circuitBreakerOpen) return false;
        long elapsed = System.currentTimeMillis() - lastFailureTime;
        if (elapsed >= COOLDOWN_MS) {
            circuitBreakerOpen = false;
            return false;
        }
        return true;
    }

    public static void resetCircuitBreaker() {
        circuitBreakerOpen = false;
        lastFailureTime = 0;
    }

    /**
     * Opens and returns a new JDBC connection to PostgreSQL/Supabase.
     * The caller is responsible for closing the returned connection.
     */
    public static Connection getConnection() throws SQLException {
        if (circuitBreakerOpen) {
            long elapsed = System.currentTimeMillis() - lastFailureTime;
            if (elapsed < COOLDOWN_MS) {
                throw new SQLException("Database circuit breaker active (" + ((COOLDOWN_MS - elapsed) / 1000) + "s cooldown remaining). Using local fallback store.");
            }
        }

        String host = getRequiredEnvironmentVariable(HOST_ENV);
        String port = ConfigManager.get(PORT_ENV, "5432");
        String database = ConfigManager.get(NAME_ENV, "postgres");
        String user = getRequiredEnvironmentVariable(USER_ENV);
        String password = getRequiredEnvironmentVariable(PASSWORD_ENV);
        String sslMode = ConfigManager.get(SSLMODE_ENV, "require").trim();
        if (!"require".equalsIgnoreCase(sslMode)
                && !"verify-ca".equalsIgnoreCase(sslMode)
                && !"verify-full".equalsIgnoreCase(sslMode)) {
            throw new SQLException("SSL is required for database connections (" + SSLMODE_ENV
                    + " must be require, verify-ca, or verify-full; got: " + sslMode + ")");
        }

        int connectTimeout = ConfigManager.getInt("COLDFLOW_DB_CONNECT_TIMEOUT", 4);
        int socketTimeout = ConfigManager.getInt("COLDFLOW_DB_SOCKET_TIMEOUT", 8);

        String url = "jdbc:postgresql://" + host + ":" + port + "/"
                + database + "?sslmode=" + sslMode
                + "&connectTimeout=" + connectTimeout
                + "&socketTimeout=" + socketTimeout;

        try {
            Connection con = DriverManager.getConnection(url, user, password);
            circuitBreakerOpen = false;
            lastConnected = true;
            lastErrorMessage = null;
            return con;
        } catch (SQLException ex) {
            circuitBreakerOpen = true;
            lastConnected = false;
            lastErrorMessage = ex.getMessage();
            lastFailureTime = System.currentTimeMillis();
            throw ex;
        }
    }

    private static String getRequiredEnvironmentVariable(String name) throws SQLException {
        String value = ConfigManager.get(name);
        if (value == null || value.isBlank()) {
            lastConnected = false;
            lastErrorMessage = "Missing environment configuration: " + name;
            throw new SQLException("Required environment variable is not configured: " + name + " (set in OS env or .env file)");
        }
        return value.trim();
    }

    /**
     * Tests the database connection and prints a concise result.
     */
    public static void testConnection() {
        System.out.println("================================");
        System.out.println(" COLDFLOW DATABASE CONNECTION");
        System.out.println("================================");

        try (Connection connection = getConnection()) {
            if (connection.isValid(5)) {
                System.out.println("Connected to PostgreSQL/Supabase successfully!");
            } else {
                System.out.println("Database connection could not be validated.");
            }
        } catch (SQLException e) {
            System.out.println("Database connection failed!");
            System.out.println("Error: " + e.getMessage());
        }

        System.out.println("================================");
    }
}
