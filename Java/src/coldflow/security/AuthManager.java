package coldflow.security;

import coldflow.ConfigManager;
import coldflow.SystemLogger;
import coldflow.database.DatabaseManager;

import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Zero-dependency PBKDF2 + HMAC-SHA256 JWT authentication and RBAC manager for ColdFlow.
 * Persists user accounts in PostgreSQL (`coldflow_users`) with seamless in-memory fallback
 * when running offline or in isolated test environments.
 */
public class AuthManager {

    public enum Role {
        VIEWER(1),
        OPERATOR(2),
        ADMIN(3);

        private final int level;
        Role(int level) { this.level = level; }
        public boolean satisfies(Role required) { return this.level >= required.level; }

        public static Role parse(String value) {
            if (value == null) return VIEWER;
            try {
                return Role.valueOf(value.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                return VIEWER;
            }
        }
    }

    public static class UserRecord {
        public final String username;
        public final String displayName;
        public final Role role;
        public final String passwordHash;
        public final boolean active;

        public UserRecord(String username, String displayName, Role role, String passwordHash, boolean active) {
            this.username = username;
            this.displayName = displayName;
            this.role = role;
            this.passwordHash = passwordHash;
            this.active = active;
        }
    }

    public static class AuthSession {
        public final String username;
        public final String displayName;
        public final Role role;
        public final long expiresAtEpochSec;

        public AuthSession(String username, String displayName, Role role, long expiresAtEpochSec) {
            this.username = username;
            this.displayName = displayName;
            this.role = role;
            this.expiresAtEpochSec = expiresAtEpochSec;
        }
    }

    private static final int PBKDF2_ITERATIONS = 65_536;
    private static final int PBKDF2_KEY_LEN = 256;
    private static final long DEFAULT_TOKEN_TTL_SEC = 12L * 3600L; // 12 hours
    private static final long SSE_TICKET_TTL_MS = 60_000L;         // 60 seconds

    private final SecureRandom rng = new SecureRandom();
    private final byte[] jwtSecret;
    private final boolean authEnabled;
    private final Map<String, UserRecord> localUsers = new ConcurrentHashMap<>();
    private final Map<String, AuthSession> sseTickets = new ConcurrentHashMap<>();
    private final Map<String, Long> sseTicketExpiry = new ConcurrentHashMap<>();

    public AuthManager() {
        this.authEnabled = ConfigManager.getBoolean("COLDFLOW_AUTH_ENABLED", true);

        String configuredSecret = ConfigManager.get("COLDFLOW_AUTH_SECRET");
        boolean production = ConfigManager.isProductionMode();
        if (configuredSecret != null && !configuredSecret.isBlank()) {
            if (production && configuredSecret.length() < 16) {
                throw new IllegalStateException(
                        "FATAL SECURITY ERROR: COLDFLOW_AUTH_SECRET must be at least 16 characters in production (COLDFLOW_PRODUCTION=true).");
            }
            this.jwtSecret = configuredSecret.getBytes(StandardCharsets.UTF_8);
        } else if (production && this.authEnabled) {
            throw new IllegalStateException(
                    "FATAL SECURITY ERROR: COLDFLOW_AUTH_SECRET is missing in production mode (COLDFLOW_PRODUCTION=true). Refusing to start.");
        } else {
            byte[] randomKey = new byte[32];
            rng.nextBytes(randomKey);
            this.jwtSecret = randomKey;
            String warnMsg = "WARNING [SECURITY]: COLDFLOW_AUTH_SECRET not set; using ephemeral development key. Tokens will NOT persist across restarts.";
            System.err.println(warnMsg);
            SystemLogger.log("WARN", "SECURITY", warnMsg);
        }

        ensureSchemaAndBootstrapUsers();
    }

    public boolean isAuthEnabled() {
        return authEnabled;
    }

    public boolean hasAnyUsers() {
        return !listUsersSafe().isEmpty();
    }

    private void ensureSchemaAndBootstrapUsers() {
        if (DatabaseManager.isConfigured() && !DatabaseManager.isCircuitBreakerOpen()) {
            String createSql = """
                CREATE TABLE IF NOT EXISTS coldflow_users (
                    username VARCHAR(64) PRIMARY KEY,
                    display_name VARCHAR(120) NOT NULL,
                    role VARCHAR(24) NOT NULL,
                    password_hash VARCHAR(256) NOT NULL,
                    active BOOLEAN NOT NULL DEFAULT TRUE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
                """;
            try (Connection con = DatabaseManager.getConnection();
                 Statement st = con.createStatement()) {
                st.execute(createSql);
                loadUsersFromDb(con);
            } catch (Exception ex) {
                SystemLogger.log("WARN", "SECURITY", "User table init skipped (DB offline): " + ex.getMessage());
            }
        }

        // Seed bootstrap users from environment variables if configured and missing
        seedFromEnv("COLDFLOW_BOOTSTRAP_ADMIN_USER", "COLDFLOW_BOOTSTRAP_ADMIN_PASSWORD", "Warehouse Administrator", Role.ADMIN);
        seedFromEnv("COLDFLOW_BOOTSTRAP_OPERATOR_USER", "COLDFLOW_BOOTSTRAP_OPERATOR_PASSWORD", "Floor Operator", Role.OPERATOR);
        seedFromEnv("COLDFLOW_BOOTSTRAP_VIEWER_USER", "COLDFLOW_BOOTSTRAP_VIEWER_PASSWORD", "Audit Viewer", Role.VIEWER);
    }

    private void seedFromEnv(String userEnv, String passEnv, String defaultDisplay, Role role) {
        String username = ConfigManager.get(userEnv);
        String password = ConfigManager.get(passEnv);
        if (username != null && !username.isBlank() && password != null && !password.isBlank()) {
            String normalized = username.trim().toLowerCase(Locale.ROOT);
            if (!localUsers.containsKey(normalized)) {
                try {
                    createUserInternal(normalized, defaultDisplay, role, password);
                } catch (Exception ignored) {}
            }
        }
    }

    private void loadUsersFromDb(Connection con) throws SQLException {
        String sql = "SELECT username, display_name, role, password_hash, active FROM coldflow_users";
        try (PreparedStatement ps = con.prepareStatement(sql);
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) {
                String uname = rs.getString("username").toLowerCase(Locale.ROOT);
                UserRecord rec = new UserRecord(
                        uname,
                        rs.getString("display_name"),
                        Role.parse(rs.getString("role")),
                        rs.getString("password_hash"),
                        rs.getBoolean("active")
                );
                localUsers.put(uname, rec);
            }
        }
    }

    public synchronized UserRecord registerInitialAdmin(String username, String displayName, String password) {
        if (hasAnyUsers()) {
            throw new IllegalStateException("Initial setup already completed; users already exist.");
        }
        return createUser(username, displayName == null || displayName.isBlank() ? "Administrator" : displayName, Role.ADMIN, password);
    }

    public synchronized UserRecord createUser(String username, String displayName, Role role, String rawPassword) {
        if (username == null || !username.trim().matches("[A-Za-z0-9._-]{3,48}")) {
            throw new IllegalArgumentException("Username must be 3-48 alphanumeric/._- characters.");
        }
        if (rawPassword == null || rawPassword.length() < 8) {
            throw new IllegalArgumentException("Password must be at least 8 characters long.");
        }
        String normalized = username.trim().toLowerCase(Locale.ROOT);
        if (localUsers.containsKey(normalized)) {
            throw new IllegalStateException("Username already exists: " + normalized);
        }
        return createUserInternal(normalized, displayName == null || displayName.isBlank() ? normalized : displayName.trim(), role, rawPassword);
    }

    private UserRecord createUserInternal(String username, String displayName, Role role, String rawPassword) {
        String hash = hashPassword(rawPassword);
        UserRecord rec = new UserRecord(username, displayName, role, hash, true);

        if (DatabaseManager.isConfigured() && !DatabaseManager.isCircuitBreakerOpen()) {
            String sql = """
                INSERT INTO coldflow_users (username, display_name, role, password_hash, active)
                VALUES (?, ?, ?, ?, TRUE)
                ON CONFLICT (username) DO NOTHING
                """;
            try (Connection con = DatabaseManager.getConnection();
                 PreparedStatement ps = con.prepareStatement(sql)) {
                ps.setString(1, rec.username);
                ps.setString(2, rec.displayName);
                ps.setString(3, rec.role.name());
                ps.setString(4, rec.passwordHash);
                ps.executeUpdate();
            } catch (Exception ex) {
                SystemLogger.log("WARN", "SECURITY", "Could not persist user '" + username + "' to PostgreSQL: " + ex.getMessage());
            }
        }

        localUsers.put(username, rec);
        SystemLogger.log("INFO", "SECURITY", "Provisioned user '" + username + "' with role " + role.name());
        return rec;
    }

    public AuthSession authenticate(String username, String rawPassword) {
        if (username == null || rawPassword == null) return null;
        String normalized = username.trim().toLowerCase(Locale.ROOT);
        UserRecord user = localUsers.get(normalized);

        if (user == null && DatabaseManager.isConfigured() && !DatabaseManager.isCircuitBreakerOpen()) {
            try (Connection con = DatabaseManager.getConnection()) {
                loadUsersFromDb(con);
                user = localUsers.get(normalized);
            } catch (Exception ignored) {}
        }

        if (user == null || !user.active) return null;
        if (!verifyPassword(rawPassword, user.passwordHash)) return null;

        long exp = Instant.now().getEpochSecond() + DEFAULT_TOKEN_TTL_SEC;
        return new AuthSession(user.username, user.displayName, user.role, exp);
    }

    public String issueToken(AuthSession session) {
        long iat = Instant.now().getEpochSecond();
        String headerJson = "{\"alg\":\"HS256\",\"typ\":\"JWT\"}";
        String payloadJson = String.format(Locale.ROOT,
                "{\"sub\":\"%s\",\"name\":\"%s\",\"role\":\"%s\",\"iat\":%d,\"exp\":%d}",
                escapeJson(session.username),
                escapeJson(session.displayName),
                session.role.name(),
                iat,
                session.expiresAtEpochSec
        );
        String headerB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(headerJson.getBytes(StandardCharsets.UTF_8));
        String payloadB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(payloadJson.getBytes(StandardCharsets.UTF_8));
        String signingInput = headerB64 + "." + payloadB64;
        String sigB64 = hmacSha256Base64Url(signingInput);
        return signingInput + "." + sigB64;
    }

    public AuthSession verifyToken(String token) {
        if (token == null || token.isBlank()) return null;
        String[] parts = token.trim().split("\\.");
        if (parts.length != 3) return null;

        String signingInput = parts[0] + "." + parts[1];
        String expectedSig = hmacSha256Base64Url(signingInput);
        if (!MessageDigest.isEqual(expectedSig.getBytes(StandardCharsets.UTF_8), parts[2].getBytes(StandardCharsets.UTF_8))) {
            return null;
        }

        try {
            String payloadJson = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
            Map<String, String> fields = parseFlatJsonObject(payloadJson);
            long exp = Long.parseLong(fields.getOrDefault("exp", "0"));
            if (Instant.now().getEpochSecond() > exp) {
                return null;
            }
            String sub = fields.get("sub");
            if (sub == null || sub.isBlank()) return null;
            String name = fields.getOrDefault("name", sub);
            Role role = Role.parse(fields.get("role"));
            return new AuthSession(sub, name, role, exp);
        } catch (Exception ex) {
            return null;
        }
    }

    public String createSseTicket(AuthSession session) {
        pruneExpiredSseTickets();
        byte[] bytes = new byte[24];
        rng.nextBytes(bytes);
        String ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        sseTickets.put(ticket, session);
        sseTicketExpiry.put(ticket, System.currentTimeMillis() + SSE_TICKET_TTL_MS);
        return ticket;
    }

    public AuthSession consumeSseTicket(String ticket) {
        pruneExpiredSseTickets();
        if (ticket == null || ticket.isBlank()) return null;
        Long exp = sseTicketExpiry.remove(ticket);
        AuthSession session = sseTickets.remove(ticket);
        if (exp == null || session == null || System.currentTimeMillis() > exp) {
            return null;
        }
        return session;
    }

    private void pruneExpiredSseTickets() {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, Long> e : sseTicketExpiry.entrySet()) {
            if (now > e.getValue()) {
                sseTicketExpiry.remove(e.getKey());
                sseTickets.remove(e.getKey());
            }
        }
    }

    public List<Map<String, Object>> listUsersSafe() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (UserRecord u : localUsers.values()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("username", u.username);
            m.put("displayName", u.displayName);
            m.put("role", u.role.name());
            m.put("active", u.active);
            out.add(m);
        }
        out.sort(Comparator.comparing(m -> String.valueOf(m.get("username"))));
        return out;
    }

    private String hashPassword(String rawPassword) {
        byte[] salt = new byte[16];
        rng.nextBytes(salt);
        byte[] derived = pbkdf2(rawPassword.toCharArray(), salt);
        return "pbkdf2$" + PBKDF2_ITERATIONS + "$"
                + Base64.getEncoder().encodeToString(salt) + "$"
                + Base64.getEncoder().encodeToString(derived);
    }

    private boolean verifyPassword(String rawPassword, String stored) {
        if (stored == null || !stored.startsWith("pbkdf2$")) return false;
        String[] parts = stored.split("\\$");
        if (parts.length != 4) return false;
        try {
            int iters = Integer.parseInt(parts[1]);
            byte[] salt = Base64.getDecoder().decode(parts[2]);
            byte[] expected = Base64.getDecoder().decode(parts[3]);
            PBEKeySpec spec = new PBEKeySpec(rawPassword.toCharArray(), salt, iters, expected.length * 8);
            SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            byte[] actual = skf.generateSecret(spec).getEncoded();
            return MessageDigest.isEqual(expected, actual);
        } catch (Exception ex) {
            return false;
        }
    }

    private byte[] pbkdf2(char[] password, byte[] salt) {
        try {
            PBEKeySpec spec = new PBEKeySpec(password, salt, PBKDF2_ITERATIONS, PBKDF2_KEY_LEN);
            SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
            return skf.generateSecret(spec).getEncoded();
        } catch (Exception ex) {
            throw new IllegalStateException("PBKDF2 unavailable", ex);
        }
    }

    private String hmacSha256Base64Url(String input) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(jwtSecret, "HmacSHA256"));
            byte[] raw = mac.doFinal(input.getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        } catch (Exception ex) {
            throw new IllegalStateException("HmacSHA256 unavailable", ex);
        }
    }

    private static String escapeJson(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static Map<String, String> parseFlatJsonObject(String json) {
        Map<String, String> map = new HashMap<>();
        String trimmed = json.trim();
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
            trimmed = trimmed.substring(1, trimmed.length() - 1);
        }
        for (String pair : trimmed.split(",(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)")) {
            int idx = pair.indexOf(':');
            if (idx <= 0) continue;
            String k = pair.substring(0, idx).trim().replaceAll("^\"|\"$", "");
            String v = pair.substring(idx + 1).trim().replaceAll("^\"|\"$", "");
            map.put(k, v);
        }
        return map;
    }
}
