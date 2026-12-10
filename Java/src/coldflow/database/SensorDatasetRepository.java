package coldflow.database;

import coldflow.SensorDatasetReading;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;

public class SensorDatasetRepository {

    private static final String INSERT_SQL =
            "INSERT INTO sensor_readings " +
            "(sensor_id, recorded_at, temperature, humidity) " +
            "VALUES (?, ?, ?, ?) " +
            "ON CONFLICT (sensor_id, recorded_at) DO NOTHING";

    private static final String SELECT_ALL =
            "SELECT sensor_id, recorded_at, temperature, humidity " +
            "FROM sensor_readings " +
            "ORDER BY sensor_id ASC, recorded_at ASC";

    /**
     * Inserts sensor readings in batches.
     * Used by SensorDatasetBulkImporter.
     */
    public int insertBatch(Connection connection,
                           List<SensorDatasetReading> readings)
            throws SQLException {

        if (connection == null) {
            throw new IllegalArgumentException(
                    "Database connection cannot be null.");
        }

        if (readings == null || readings.isEmpty()) {
            return 0;
        }

        int inserted = 0;

        try (PreparedStatement statement =
                     connection.prepareStatement(INSERT_SQL)) {

            for (SensorDatasetReading reading : readings) {

                if (reading == null
                        || reading.getSensorId() == null
                        || reading.getTimestamp() == null) {
                    throw new SQLException(
                            "Sensor reading is missing its sensor ID or timestamp.");
                }

                statement.setString(1, reading.getSensorId());

                statement.setTimestamp(
                        2, Timestamp.valueOf(reading.getTimestamp()));

                if (reading.getTemperature() == null) {
                    statement.setNull(3, Types.DOUBLE);
                } else {
                    statement.setDouble(3, reading.getTemperature());
                }

                if (reading.getHumidity() == null) {
                    statement.setNull(4, Types.DOUBLE);
                } else {
                    statement.setDouble(4, reading.getHumidity());
                }

                statement.addBatch();
            }

            int[] results = statement.executeBatch();

            for (int result : results) {
                if (result > 0) {
                    inserted += result;
                } else if (result == PreparedStatement.SUCCESS_NO_INFO) {
                    inserted++;
                }
            }
        }

        return inserted;
    }

    /**
     * Retrieves all historical sensor readings from Supabase.
     * Used by Sensor Monitoring.
     * If Supabase is offline or circuit breaker is active, seamlessly falls back
     * to the local preprocessed CSV dataset in data/preprocessed.
     */
    public List<SensorDatasetReading> getAllReadings() {
        if (DatabaseManager.isCircuitBreakerOpen()) {
            System.out.println("Supabase circuit breaker active; loading preprocessed local sensor dataset...");
            return loadLocalCsvReadings();
        }

        List<SensorDatasetReading> readings =
                new ArrayList<>(1_420_000);

        try (Connection connection = DatabaseManager.getConnection()) {

            if (connection == null || !connection.isValid(10)) {
                throw new SQLException(
                        "Could not establish a valid Supabase connection.");
            }

            boolean originalAutoCommit = connection.getAutoCommit();

            try {
                connection.setAutoCommit(false);

                try (PreparedStatement statement =
                             connection.prepareStatement(
                                     SELECT_ALL,
                                     ResultSet.TYPE_FORWARD_ONLY,
                                     ResultSet.CONCUR_READ_ONLY)) {

                    statement.setFetchSize(5000);
                    statement.setQueryTimeout(180);

                    try (ResultSet resultSet = statement.executeQuery()) {

                        while (resultSet.next()) {

                            String sensorId =
                                     resultSet.getString("sensor_id");

                            Timestamp recordedAt =
                                    resultSet.getTimestamp("recorded_at");

                            if (sensorId == null || recordedAt == null) {
                                continue;
                            }

                            double temperatureValue =
                                    resultSet.getDouble("temperature");

                            Double temperature =
                                    resultSet.wasNull()
                                            ? null : temperatureValue;

                            double humidityValue =
                                    resultSet.getDouble("humidity");

                            Double humidity =
                                    resultSet.wasNull()
                                            ? null : humidityValue;

                            readings.add(new SensorDatasetReading(
                                    sensorId,
                                    recordedAt.toLocalDateTime(),
                                    temperature,
                                    humidity));
                        }
                    }
                }

                connection.commit();

            } catch (SQLException | RuntimeException ex) {

                try {
                    connection.rollback();
                } catch (SQLException rollbackException) {
                    ex.addSuppressed(rollbackException);
                }

                throw ex;

            } finally {

                try {
                    connection.setAutoCommit(originalAutoCommit);
                } catch (SQLException ignored) {
                    // Connection is closing.
                }
            }
        } catch (SQLException ex) {
            System.out.println("Supabase sensor query failed (" + ex.getMessage() + "); falling back to local dataset.");
            return loadLocalCsvReadings();
        }

        if (readings.isEmpty()) {
            return loadLocalCsvReadings();
        }

        return readings;
    }

    /**
     * Loads sensor readings from the local preprocessed CSV files.
     */
    public static List<SensorDatasetReading> loadLocalCsvReadings() {
        java.io.File[] candidateDirs = {
            new java.io.File("data/preprocessed"),
            new java.io.File("../data/preprocessed"),
            new java.io.File(System.getProperty("user.dir", "."), "data/preprocessed")
        };
        for (java.io.File dir : candidateDirs) {
            if (dir.exists() && dir.isDirectory()) {
                try {
                    coldflow.SensorDataImporter importer = new coldflow.SensorDataImporter();
                    coldflow.SensorDataImporter.ImportResult res = importer.importDirectory(dir.toPath());
                    if (res != null && res.getReadings() != null && !res.getReadings().isEmpty()) {
                        System.out.println("Successfully loaded " + res.getReadings().size() + " local sensor readings from " + dir.getPath());
                        return res.getReadings();
                    }
                } catch (Exception ex) {
                    System.err.println("Could not import local preprocessed CSVs from " + dir.getPath() + ": " + ex.getMessage());
                }
            }
        }

        // Fast fallback dataset if files not found
        List<SensorDatasetReading> fallback = new ArrayList<>(900);
        java.time.LocalDateTime now = java.time.LocalDateTime.now();
        for (int s = 1; s <= 9; s++) {
            String sid = String.format("SENSOR%02d", s);
            double baseT = s <= 3 ? -20.0 : s <= 6 ? 4.0 : 25.0;
            for (int i = 100; i >= 0; i--) {
                fallback.add(new SensorDatasetReading(sid, now.minusMinutes(i * 10), baseT + Math.sin(i * 0.2) * 1.2, 65.0 + Math.cos(i * 0.2) * 5.0));
            }
        }
        return fallback;
    }

    public static class SensorSummary {
        public final String sensorId;
        public final String startTime;
        public final String endTime;
        public final long totalRecords;
        public final Double avgTemperature;
        public final Double avgHumidity;

        public SensorSummary(String sensorId, String startTime, String endTime,
                             long totalRecords, Double avgTemperature, Double avgHumidity) {
            this.sensorId = sensorId;
            this.startTime = startTime;
            this.endTime = endTime;
            this.totalRecords = totalRecords;
            this.avgTemperature = avgTemperature;
            this.avgHumidity = avgHumidity;
        }
    }

    /**
     * High-speed summary of all sensors without loading raw data.
     */
    public List<SensorSummary> getSensorSummaryList() throws SQLException {
        List<SensorSummary> list = new ArrayList<>();
        String sql = """
            SELECT sensor_id,
                   MIN(recorded_at) as start_time,
                   MAX(recorded_at) as end_time,
                   COUNT(*) as total_records,
                   ROUND(AVG(temperature)::numeric, 2) as avg_temp,
                   ROUND(AVG(humidity)::numeric, 2) as avg_hum
            FROM sensor_readings
            GROUP BY sensor_id
            ORDER BY sensor_id ASC
            """;

        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                String sid = rs.getString("sensor_id");
                Timestamp st = rs.getTimestamp("start_time");
                Timestamp et = rs.getTimestamp("end_time");
                long count = rs.getLong("total_records");
                double atVal = rs.getDouble("avg_temp");
                Double avgT = rs.wasNull() ? null : atVal;
                double ahVal = rs.getDouble("avg_hum");
                Double avgH = rs.wasNull() ? null : ahVal;

                list.add(new SensorSummary(
                        sid,
                        st != null ? st.toString() : "",
                        et != null ? et.toString() : "",
                        count,
                        avgT,
                        avgH
                ));
            }
        }
        return list;
    }

    /**
     * Efficient server-side downsampled query for time-series charts.
     */
    public List<SensorDatasetReading> getDownsampledReadings(String sensorId, int maxPoints) throws SQLException {
        if (sensorId == null || sensorId.isBlank()) {
            throw new IllegalArgumentException("Sensor ID cannot be blank.");
        }
        if (maxPoints <= 0) {
            maxPoints = 500;
        }

        List<SensorDatasetReading> readings = new ArrayList<>(maxPoints);
        String sql = """
            SELECT date_trunc('hour', recorded_at) AS time_bucket,
                   ROUND(AVG(temperature)::numeric, 2) AS avg_temp,
                   ROUND(AVG(humidity)::numeric, 2) AS avg_hum
            FROM sensor_readings
            WHERE sensor_id = ?
            GROUP BY time_bucket
            ORDER BY time_bucket ASC
            LIMIT ?
            """;

        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setString(1, sensorId);
            ps.setInt(2, maxPoints);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Timestamp ts = rs.getTimestamp("time_bucket");
                    double tVal = rs.getDouble("avg_temp");
                    Double temp = rs.wasNull() ? null : tVal;
                    double hVal = rs.getDouble("avg_hum");
                    Double hum = rs.wasNull() ? null : hVal;
                    if (ts != null) {
                        readings.add(new SensorDatasetReading(sensorId, ts.toLocalDateTime(), temp, hum));
                    }
                }
            }
        }
        return readings;
    }

    /**
     * High-precision paginated raw readings query.
     */
    public List<SensorDatasetReading> getPaginatedReadings(String sensorId, int page, int pageSize) throws SQLException {
        if (sensorId == null || sensorId.isBlank()) {
            throw new IllegalArgumentException("Sensor ID cannot be blank.");
        }
        if (page < 1) page = 1;
        if (pageSize < 1 || pageSize > 500) pageSize = 100;

        int offset = (page - 1) * pageSize;
        List<SensorDatasetReading> readings = new ArrayList<>(pageSize);
        String sql = """
            SELECT recorded_at, temperature, humidity
            FROM sensor_readings
            WHERE sensor_id = ?
            ORDER BY recorded_at DESC
            LIMIT ? OFFSET ?
            """;

        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(sql)) {
            ps.setString(1, sensorId);
            ps.setInt(2, pageSize);
            ps.setInt(3, offset);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Timestamp ts = rs.getTimestamp("recorded_at");
                    double tVal = rs.getDouble("temperature");
                    Double temp = rs.wasNull() ? null : tVal;
                    double hVal = rs.getDouble("humidity");
                    Double hum = rs.wasNull() ? null : hVal;
                    if (ts != null) {
                        readings.add(new SensorDatasetReading(sensorId, ts.toLocalDateTime(), temp, hum));
                    }
                }
            }
        }
        return readings;
    }

    private static volatile List<SensorSummary> cachedLocalSummaries = null;

    private static java.io.File resolvePreprocessedDir() {
        java.io.File[] dirs = {
                new java.io.File("data/preprocessed"),
                new java.io.File("../data/preprocessed"),
                new java.io.File("ColdFlow-Digital-Twin-main/data/preprocessed"),
                new java.io.File(System.getProperty("user.dir", "."), "data/preprocessed")
        };
        for (java.io.File d : dirs) {
            if (d.exists() && d.isDirectory()) return d;
        }
        return null;
    }

    private static java.io.File resolveSensorCsvFile(String sensorId) {
        java.io.File dir = resolvePreprocessedDir();
        if (dir == null || sensorId == null) return null;
        String safeId = sensorId.replaceAll("[^A-Za-z0-9_-]", "");
        java.io.File f = new java.io.File(dir, safeId + "_preprocessed.csv");
        return (f.exists() && f.isFile()) ? f : null;
    }

    public List<SensorSummary> getLocalCsvSummaryList() {
        if (cachedLocalSummaries != null && !cachedLocalSummaries.isEmpty()) {
            return cachedLocalSummaries;
        }
        java.io.File dir = resolvePreprocessedDir();
        if (dir == null) return List.of();

        List<SensorSummary> list = new ArrayList<>();
        java.time.format.DateTimeFormatter df = java.time.format.DateTimeFormatter.ofPattern("dd.MM.uuuu");
        java.time.format.DateTimeFormatter tf = java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss");

        for (int i = 1; i <= 9; i++) {
            String sid = String.format("SENSOR%02d", i);
            java.io.File f = new java.io.File(dir, sid + "_preprocessed.csv");
            if (!f.exists()) continue;

            long count = 0;
            double tempSum = 0;
            long tempCnt = 0;
            double humSum = 0;
            long humCnt = 0;
            String firstTs = "";
            String lastTs = "";

            try (java.io.BufferedReader br = java.nio.file.Files.newBufferedReader(f.toPath(), java.nio.charset.StandardCharsets.UTF_8)) {
                String line;
                boolean headerSkipped = false;
                while ((line = br.readLine()) != null) {
                    if (!headerSkipped) {
                        headerSkipped = true;
                        if (line.toLowerCase().startsWith("date")) continue;
                    }
                    String[] parts = line.split(";", -1);
                    if (parts.length < 4) continue;
                    count++;
                    String tsStr = parts[0].trim() + " " + parts[1].trim();
                    if (firstTs.isEmpty()) {
                        try {
                            java.time.LocalDateTime ldt = java.time.LocalDateTime.of(
                                    java.time.LocalDate.parse(parts[0].trim(), df),
                                    java.time.LocalTime.parse(parts[1].trim(), tf));
                            firstTs = ldt.toString().replace('T', ' ');
                        } catch (Exception ignored) { firstTs = tsStr; }
                    }
                    lastTs = tsStr;
                    try {
                        double t = Double.parseDouble(parts[2].trim());
                        if (Double.isFinite(t)) { tempSum += t; tempCnt++; }
                    } catch (NumberFormatException ignored) {}
                    try {
                        double h = Double.parseDouble(parts[3].trim());
                        if (Double.isFinite(h)) { humSum += h; humCnt++; }
                    } catch (NumberFormatException ignored) {}
                }
                if (!lastTs.isEmpty()) {
                    try {
                        String[] lp = lastTs.split(" ");
                        java.time.LocalDateTime ldt = java.time.LocalDateTime.of(
                                java.time.LocalDate.parse(lp[0], df),
                                java.time.LocalTime.parse(lp[1], tf));
                        lastTs = ldt.toString().replace('T', ' ');
                    } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}

            if (count > 0) {
                Double avgT = tempCnt > 0 ? Math.round((tempSum / tempCnt) * 100.0) / 100.0 : null;
                Double avgH = humCnt > 0 ? Math.round((humSum / humCnt) * 100.0) / 100.0 : null;
                list.add(new SensorSummary(sid, firstTs, lastTs, count, avgT, avgH));
            }
        }
        if (!list.isEmpty()) {
            cachedLocalSummaries = java.util.Collections.unmodifiableList(list);
        }
        return list;
    }

    public List<SensorDatasetReading> getLocalCsvDownsampled(String sensorId, int maxPoints) {
        java.io.File f = resolveSensorCsvFile(sensorId);
        if (f == null) return List.of();
        if (maxPoints <= 0) maxPoints = 500;

        java.time.format.DateTimeFormatter df = java.time.format.DateTimeFormatter.ofPattern("dd.MM.uuuu");
        java.time.format.DateTimeFormatter tf = java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss");
        java.util.Map<java.time.LocalDateTime, double[]> buckets = new java.util.LinkedHashMap<>();

        try (java.io.BufferedReader br = java.nio.file.Files.newBufferedReader(f.toPath(), java.nio.charset.StandardCharsets.UTF_8)) {
            String line;
            boolean headerSkipped = false;
            while ((line = br.readLine()) != null) {
                if (!headerSkipped) {
                    headerSkipped = true;
                    if (line.toLowerCase().startsWith("date")) continue;
                }
                String[] parts = line.split(";", -1);
                if (parts.length < 4) continue;
                try {
                    java.time.LocalDate d = java.time.LocalDate.parse(parts[0].trim(), df);
                    java.time.LocalTime t = java.time.LocalTime.parse(parts[1].trim(), tf);
                    java.time.LocalDateTime hourBucket = java.time.LocalDateTime.of(d, java.time.LocalTime.of(t.getHour(), 0));
                    double[] acc = buckets.computeIfAbsent(hourBucket, k -> new double[4]);
                    if (!parts[2].trim().isEmpty()) {
                        double temp = Double.parseDouble(parts[2].trim());
                        if (Double.isFinite(temp)) { acc[0] += temp; acc[1] += 1; }
                    }
                    if (!parts[3].trim().isEmpty()) {
                        double hum = Double.parseDouble(parts[3].trim());
                        if (Double.isFinite(hum)) { acc[2] += hum; acc[3] += 1; }
                    }
                } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {
            return List.of();
        }

        List<SensorDatasetReading> out = new ArrayList<>(Math.min(maxPoints, buckets.size()));
        int added = 0;
        for (java.util.Map.Entry<java.time.LocalDateTime, double[]> entry : buckets.entrySet()) {
            if (added >= maxPoints) break;
            double[] acc = entry.getValue();
            Double avgT = acc[1] > 0 ? Math.round((acc[0] / acc[1]) * 100.0) / 100.0 : null;
            Double avgH = acc[3] > 0 ? Math.round((acc[2] / acc[3]) * 100.0) / 100.0 : null;
            out.add(new SensorDatasetReading(sensorId, entry.getKey(), avgT, avgH));
            added++;
        }
        return out;
    }

    public List<SensorDatasetReading> getLocalCsvPaginated(String sensorId, int page, int pageSize) {
        java.io.File f = resolveSensorCsvFile(sensorId);
        if (f == null) return List.of();
        if (page < 1) page = 1;
        if (pageSize < 1 || pageSize > 500) pageSize = 100;
        long skip = (long) (page - 1) * pageSize;

        java.time.format.DateTimeFormatter df = java.time.format.DateTimeFormatter.ofPattern("dd.MM.uuuu");
        java.time.format.DateTimeFormatter tf = java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss");
        List<SensorDatasetReading> out = new ArrayList<>(pageSize);

        try (java.io.BufferedReader br = java.nio.file.Files.newBufferedReader(f.toPath(), java.nio.charset.StandardCharsets.UTF_8)) {
            String line;
            boolean headerSkipped = false;
            long rowIndex = 0;
            while ((line = br.readLine()) != null) {
                if (!headerSkipped) {
                    headerSkipped = true;
                    if (line.toLowerCase().startsWith("date")) continue;
                }
                if (rowIndex < skip) {
                    rowIndex++;
                    continue;
                }
                if (out.size() >= pageSize) break;
                String[] parts = line.split(";", -1);
                if (parts.length < 4) continue;
                try {
                    java.time.LocalDateTime ldt = java.time.LocalDateTime.of(
                            java.time.LocalDate.parse(parts[0].trim(), df),
                            java.time.LocalTime.parse(parts[1].trim(), tf));
                    Double temp = parts[2].trim().isEmpty() ? null : Double.parseDouble(parts[2].trim());
                    Double hum = parts[3].trim().isEmpty() ? null : Double.parseDouble(parts[3].trim());
                    out.add(new SensorDatasetReading(sensorId, ldt, temp, hum));
                } catch (Exception ignored) {}
                rowIndex++;
            }
        } catch (Exception ignored) {}
        return out;
    }

    public boolean insertSingleReading(String sensorId, java.time.LocalDateTime recordedAt, Double temperature, Double humidity) {
        if (!DatabaseManager.isConfigured() || DatabaseManager.isCircuitBreakerOpen()) {
            return false;
        }
        try (Connection con = DatabaseManager.getConnection();
             PreparedStatement ps = con.prepareStatement(INSERT_SQL)) {
            ps.setString(1, sensorId);
            ps.setTimestamp(2, Timestamp.valueOf(recordedAt != null ? recordedAt : java.time.LocalDateTime.now()));
            if (temperature == null) ps.setNull(3, Types.DOUBLE); else ps.setDouble(3, temperature);
            if (humidity == null) ps.setNull(4, Types.DOUBLE); else ps.setDouble(4, humidity);
            return ps.executeUpdate() > 0;
        } catch (SQLException ex) {
            return false;
        }
    }
}