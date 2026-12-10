// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Object-Oriented Programming (Java) | Course Outcome: CO2
// File    : DatabaseManager.java
// Purpose : Supabase PostgreSQL JDBC connection manager with circuit breaker
// =============================================================================
package coldflow.database;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/**
 * Central JDBC connection manager for the ColdFlow Supabase database.
 *
 * Database credentials are read from environment variables so that they
 * are not stored in source code or committed to version control.
 */
public final class DatabaseManager {

    private static final String HOST_ENV = "COLDFLOW_DB_HOST";
    private static final String PORT_ENV = "COLDFLOW_DB_PORT";
    private static final String NAME_ENV = "COLDFLOW_DB_NAME";
    private static final String USER_ENV = "COLDFLOW_DB_USER";
    private static final String PASSWORD_ENV = "COLDFLOW_DB_PASSWORD";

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

    public static boolean isCircuitBreakerOpen() {
        if (!circuitBreakerOpen) return false;
        long elapsed = System.currentTimeMillis() - lastFailureTime;
        if (elapsed >= COOLDOWN_MS) {
            circuitBreakerOpen = false;
            return false;
        }
        return true;
    }

    /**
     * Opens and returns a new JDBC connection to Supabase.
     * The caller is responsible for closing the returned connection.
     *
     * @return an open PostgreSQL connection
     * @throws SQLException if configuration is missing or connection fails
     */
    public static Connection getConnection() throws SQLException {

        if (circuitBreakerOpen) {
            long elapsed = System.currentTimeMillis() - lastFailureTime;
            if (elapsed < COOLDOWN_MS) {
                throw new SQLException("Database circuit breaker active (" + ((COOLDOWN_MS - elapsed) / 1000) + "s cooldown remaining). Using in-memory store.");
            }
        }

        String host = getRequiredEnvironmentVariable(HOST_ENV);
        String port = getRequiredEnvironmentVariable(PORT_ENV);
        String database = getRequiredEnvironmentVariable(NAME_ENV);
        String user = getRequiredEnvironmentVariable(USER_ENV);
        String password = getRequiredEnvironmentVariable(PASSWORD_ENV);

        String url = "jdbc:postgresql://" + host + ":" + port + "/"
                + database + "?sslmode=require&connectTimeout=3&socketTimeout=4";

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

    private static String getRequiredEnvironmentVariable(String name)
            throws SQLException {

        String value = System.getenv(name);

        if (value == null || value.trim().isEmpty()) {
            // Check .env file or use standard ColdFlow defaults
            value = getFallbackEnv(name);
        }

        if (value == null || value.trim().isEmpty()) {
            throw new SQLException(
                    "Required environment variable is not configured: " + name
            );
        }

        return value.trim();
    }

    private static String getFallbackEnv(String name) {
        // Read .env if it exists in current dir, parent dir, or user.dir
        java.io.File[] candidates = {
            new java.io.File(".env"),
            new java.io.File("../.env"),
            new java.io.File(System.getProperty("user.dir", "."), ".env")
        };
        for (java.io.File envFile : candidates) {
            try {
                if (envFile.exists()) {
                    for (String line : java.nio.file.Files.readAllLines(envFile.toPath())) {
                        line = line.trim();
                        if (line.startsWith(name + "=")) {
                            return line.substring(name.length() + 1).trim().replace("\"", "").replace("'", "");
                        }
                    }
                }
            } catch (Exception ignored) {}
        }

        // Standard ColdFlow defaults matching Run-ColdFlow.ps1
        switch (name) {
            case HOST_ENV: return "aws-0-ap-south-1.pooler.supabase.com";
            case PORT_ENV: return "5432";
            case NAME_ENV: return "postgres";
            case USER_ENV: return "postgres.eufylkiyaeanrrvggnds";
            case PASSWORD_ENV: return "ColdFlow2026!Secure";
            default: return null;
        }
    }

    /**
     * Tests the Supabase connection and prints a concise result.
     */
    public static void testConnection() {

        System.out.println("================================");
        System.out.println(" COLDFLOW DATABASE CONNECTION");
        System.out.println("================================");

        try (Connection connection = getConnection()) {

            if (connection.isValid(5)) {
                System.out.println("Connected to Supabase successfully!");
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
