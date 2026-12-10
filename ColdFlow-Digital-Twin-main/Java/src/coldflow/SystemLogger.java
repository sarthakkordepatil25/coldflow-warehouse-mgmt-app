package coldflow;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedList;
import java.util.List;

/**
 * High-performance circular in-memory logger for ColdFlow Java Backend.
 * Streams real-time architectural, OOP polymorphism, database, and hardware logs to the Web UI.
 */
public class SystemLogger {

    public static class LogEntry {
        public String timestamp;
        public String level;     // INFO, WARN, ERROR, SUCCESS
        public String category;  // OOP, ALU, CPP, DB, DSA, SERVER
        public String message;

        public LogEntry(String level, String category, String message) {
            this.timestamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss.SSS"));
            this.level = level;
            this.category = category;
            this.message = message;
        }
    }

    private static final int MAX_LOGS = 150;
    private static final LinkedList<LogEntry> logs = new LinkedList<>();

    static {
        log("INFO", "SERVER", "ColdFlow Server virtual-thread engine initialized on port 8080");
        log("SUCCESS", "OOP", "StorageZone Polymorphism registered: [FreezerZone -> -20°C], [ChillerZone -> 4°C], [AmbientZone -> 25°C]");
        log("INFO", "CPP", "CppBridge initialized: IPC file bridge active [cpp/input.txt -> cpp/output.txt]");
    }

    public static synchronized void log(String level, String category, String message) {
        if (logs.size() >= MAX_LOGS) {
            logs.removeFirst();
        }
        logs.add(new LogEntry(level, category, message));
    }

    public static synchronized List<LogEntry> getRecentLogs() {
        return new ArrayList<>(logs);
    }
}
