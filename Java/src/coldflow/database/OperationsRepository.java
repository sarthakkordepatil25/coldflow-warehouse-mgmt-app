package coldflow.database;

import coldflow.Batch;
import coldflow.DispatchStack;
import coldflow.SystemLogger;

import java.sql.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;

/**
 * Non-destructive operational persistence for dispatch audit history and alert states.
 * Uses CREATE TABLE IF NOT EXISTS so existing schema tables remain untouched.
 */
public class OperationsRepository {

    private volatile boolean schemaInitialized = false;

    public synchronized void ensureSchema() {
        if (schemaInitialized || !DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) {
            return;
        }
        String sqlDispatch = """
            CREATE TABLE IF NOT EXISTS dispatch_history (
                dispatch_id BIGSERIAL PRIMARY KEY,
                batch_id VARCHAR(50) NOT NULL,
                product_name VARCHAR(120) NOT NULL,
                quantity INTEGER NOT NULL,
                expiry_date DATE NOT NULL,
                zone_name VARCHAR(50) NOT NULL,
                dispatched_by VARCHAR(64) DEFAULT 'system',
                dispatched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                undone BOOLEAN NOT NULL DEFAULT FALSE
            )
            """;
        String sqlAlerts = """
            CREATE TABLE IF NOT EXISTS alert_events (
                alert_id VARCHAR(120) PRIMARY KEY,
                alert_type VARCHAR(50) NOT NULL,
                severity VARCHAR(24) NOT NULL,
                zone_name VARCHAR(50),
                batch_id VARCHAR(50),
                message TEXT NOT NULL,
                status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
                updated_by VARCHAR(64) DEFAULT 'system',
                event_timestamp VARCHAR(40) NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """;
        try (Connection con = DatabaseManager.getConnection();
             Statement st = con.createStatement()) {
            st.execute(sqlDispatch);
            st.execute(sqlAlerts);
            schemaInitialized = true;
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Operational tables initialization skipped: " + ex.getMessage());
        }
    }

    public boolean updateZoneTargetTemperature(String zoneName, double targetTemperature) {
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) {
            return false;
        }
        String sql = "UPDATE storage_zones SET target_temperature = ?, updated_at = CURRENT_TIMESTAMP WHERE LOWER(zone_name) = LOWER(?)";
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setDouble(1, targetTemperature);
            ps.setString(2, zoneName);
            return ps.executeUpdate() > 0;
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Could not persist zone target update: " + ex.getMessage());
            return false;
        }
    }

    public void recordDispatch(Batch batch, String username) {
        if (batch == null || !DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return;
        ensureSchema();
        String sql = """
            INSERT INTO dispatch_history (batch_id, product_name, quantity, expiry_date, zone_name, dispatched_by, undone)
            VALUES (?, ?, ?, ?, ?, ?, FALSE)
            """;
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setString(1, batch.getBatchId());
            ps.setString(2, batch.getProductName());
            ps.setInt(3, batch.getQuantity());
            ps.setDate(4, java.sql.Date.valueOf(batch.getExpiryDate()));
            ps.setString(5, batch.getZoneName());
            ps.setString(6, username == null ? "system" : username);
            ps.executeUpdate();
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Failed to record dispatch history: " + ex.getMessage());
        }
    }

    public void markDispatchUndone(String batchId) {
        if (batchId == null || !DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return;
        ensureSchema();
        String sql = """
            UPDATE dispatch_history
            SET undone = TRUE
            WHERE dispatch_id = (
                SELECT dispatch_id FROM dispatch_history
                WHERE batch_id = ? AND undone = FALSE
                ORDER BY dispatch_id DESC
                LIMIT 1
            )
            """;
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setString(1, batchId);
            ps.executeUpdate();
        } catch (Exception ex) {
            SystemLogger.log("WARN", "DB", "Failed to mark dispatch undone: " + ex.getMessage());
        }
    }

    public List<Map<String, Object>> getRecentDispatches(int limit) {
        List<Map<String, Object>> rows = new ArrayList<>();
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return rows;
        ensureSchema();
        String sql = """
            SELECT dispatch_id, batch_id, product_name, quantity, expiry_date, zone_name, dispatched_by, dispatched_at, undone
            FROM dispatch_history
            ORDER BY dispatch_id DESC
            LIMIT ?
            """;
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setInt(1, Math.max(1, Math.min(limit, 200)));
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("dispatchId", rs.getLong("dispatch_id"));
                    row.put("batchId", rs.getString("batch_id"));
                    row.put("productName", rs.getString("product_name"));
                    row.put("quantity", rs.getInt("quantity"));
                    java.sql.Date exp = rs.getDate("expiry_date");
                    row.put("expiryDate", exp != null ? exp.toString() : "");
                    row.put("zoneName", rs.getString("zone_name"));
                    row.put("dispatchedBy", rs.getString("dispatched_by"));
                    Timestamp ts = rs.getTimestamp("dispatched_at");
                    row.put("dispatchedAt", ts != null ? ts.toLocalDateTime().toString() : "");
                    row.put("undone", rs.getBoolean("undone"));
                    rows.add(row);
                }
            }
        } catch (Exception ignored) {}
        return rows;
    }

    public void loadActiveDispatchStack(DispatchStack stack) {
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return;
        ensureSchema();
        String sql = """
            SELECT batch_id, product_name, quantity, expiry_date, zone_name
            FROM dispatch_history
            WHERE undone = FALSE
            ORDER BY dispatch_id ASC
            LIMIT 50
            """;
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                java.sql.Date exp = rs.getDate("expiry_date");
                LocalDate expiry = exp != null ? exp.toLocalDate() : LocalDate.now().plusDays(7);
                Batch b = new Batch(
                        rs.getString("batch_id"),
                        rs.getString("product_name"),
                        rs.getInt("quantity"),
                        expiry,
                        rs.getString("zone_name")
                );
                stack.push(b);
            }
        } catch (Exception ignored) {}
    }

    public void upsertAlert(Map<String, Object> alert, String username) {
        if (alert == null || !DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return;
        ensureSchema();
        String sql = """
            INSERT INTO alert_events (alert_id, alert_type, severity, zone_name, batch_id, message, status, updated_by, event_timestamp, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT (alert_id) DO UPDATE SET
                severity = EXCLUDED.severity,
                message = EXCLUDED.message,
                status = EXCLUDED.status,
                updated_by = EXCLUDED.updated_by,
                updated_at = CURRENT_TIMESTAMP
            """;
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setString(1, String.valueOf(alert.get("id")));
            ps.setString(2, String.valueOf(alert.get("type")));
            ps.setString(3, String.valueOf(alert.get("severity")));
            ps.setString(4, alert.get("zoneName") != null ? String.valueOf(alert.get("zoneName")) : null);
            ps.setString(5, alert.get("batchId") != null ? String.valueOf(alert.get("batchId")) : null);
            ps.setString(6, String.valueOf(alert.get("message")));
            ps.setString(7, String.valueOf(alert.get("status")));
            ps.setString(8, username == null ? "system" : username);
            ps.setString(9, String.valueOf(alert.getOrDefault("timestamp", LocalDateTime.now().toString())));
            ps.executeUpdate();
        } catch (Exception ignored) {}
    }

    public void loadAlerts(Map<String, Map<String, Object>> store) {
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) return;
        ensureSchema();
        String sql = "SELECT alert_id, alert_type, severity, zone_name, batch_id, message, status, event_timestamp FROM alert_events";
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                Map<String, Object> m = new LinkedHashMap<>();
                String id = rs.getString("alert_id");
                m.put("id", id);
                m.put("type", rs.getString("alert_type"));
                m.put("severity", rs.getString("severity"));
                m.put("zoneName", rs.getString("zone_name"));
                m.put("batchId", rs.getString("batch_id"));
                m.put("message", rs.getString("message"));
                m.put("timestamp", rs.getString("event_timestamp"));
                m.put("status", rs.getString("status"));
                store.putIfAbsent(id, m);
            }
        } catch (Exception ignored) {}
    }
}
