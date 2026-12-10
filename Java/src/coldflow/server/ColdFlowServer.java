package coldflow.server;

import coldflow.*;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.*;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Embedded HTTP server hosting the ColdFlow REST API, SSE stream, and Universal PWA / Digital Twin assets.
 * Binds to BIND_ADDRESS (defaulting to 127.0.0.1 for local desktop safety or 0.0.0.0 for cloud/Render/mobile).
 */
public class ColdFlowServer {

    public static final int DEFAULT_PORT = 8080;
    private final String host;
    private final int port;
    private final FreezerZone freezer;
    private final ChillerZone chiller;
    private final AmbientZone ambient;
    private final InventoryManager inventory;
    private final Path staticFilesRoot;

    private HttpServer server;
    private ScheduledExecutorService simulationScheduler;

    public ColdFlowServer(int port, FreezerZone freezer, ChillerZone chiller,
                          AmbientZone ambient, InventoryManager inventory) {
        this(resolveDefaultHost(), port, freezer, chiller, ambient, inventory);
    }

    public ColdFlowServer(String host, int port, FreezerZone freezer, ChillerZone chiller,
                          AmbientZone ambient, InventoryManager inventory) {
        this.host = (host == null || host.isBlank()) ? resolveDefaultHost() : host.trim();
        this.port = port;
        this.freezer = freezer;
        this.chiller = chiller;
        this.ambient = ambient;
        this.inventory = inventory;
        this.staticFilesRoot = resolveStaticRoot();
    }

    private static String resolveDefaultHost() {
        String bindAddress = System.getenv("BIND_ADDRESS");
        if (bindAddress != null && !bindAddress.isBlank()) {
            return bindAddress.trim();
        }
        String dotEnvBind = ConfigManager.get("BIND_ADDRESS");
        if (dotEnvBind != null && !dotEnvBind.isBlank()) {
            return dotEnvBind.trim();
        }
        String configured = ConfigManager.get("COLDFLOW_SERVER_HOST");
        if (configured != null && !configured.isBlank()) {
            return configured.trim();
        }
        // Cloud hosts (Render, Railway, Fly, Docker) inject PORT and require 0.0.0.0 binding
        String envPort = System.getenv("PORT");
        if (envPort != null && !envPort.isBlank()) {
            return "0.0.0.0";
        }
        return "127.0.0.1";
    }

    private static Path resolveStaticRoot() {
        Path[] candidates = {
                Paths.get("web", "twin").toAbsolutePath().normalize(),
                Paths.get("..", "web", "twin").toAbsolutePath().normalize(),
                Paths.get("ColdFlow-Digital-Twin-main", "web", "twin").toAbsolutePath().normalize()
        };
        for (Path p : candidates) {
            if (Files.exists(p) && Files.isDirectory(p)) {
                return p;
            }
        }
        return candidates[0];
    }

    public synchronized void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());

        Runnable shutdownAction = this::stop;

        // API Handler
        ColdFlowApiHandler apiHandler = new ColdFlowApiHandler(
                freezer, chiller, ambient, inventory, shutdownAction
        );
        server.createContext("/api", apiHandler);

        // Static Web / PWA Asset Handler
        server.createContext("/", new StaticFileHandler(staticFilesRoot));

        server.start();
        System.out.println("==================================================");
        System.out.printf(" ColdFlow Server listening on http://%s:%d%n", host, port);
        System.out.printf(" Static web assets: %s%n", staticFilesRoot);
        System.out.println("==================================================");

        // Start background autonomous warehouse simulation (runs cycles every 3 seconds)
        simulationScheduler = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "ColdFlow-Simulation-Loop");
            t.setDaemon(true);
            return t;
        });

        simulationScheduler.scheduleAtFixedRate(() -> {
            try {
                freezer.runCycle();
                chiller.runCycle();
                ambient.runCycle();
            } catch (Exception ex) {
                System.err.println("Simulation cycle error: " + ex.getMessage());
            }
        }, 3, 3, TimeUnit.SECONDS);
    }

    public synchronized void stop() {
        System.out.println("\nShutting down ColdFlow Server...");
        if (simulationScheduler != null && !simulationScheduler.isShutdown()) {
            simulationScheduler.shutdownNow();
        }
        if (server != null) {
            server.stop(1);
        }
        System.out.println("ColdFlow Server stopped cleanly.");
    }

    /**
     * Serves HTML, CSS, JS, PWA manifests/icons, and 3D assets securely from web/twin/.
     */
    static class StaticFileHandler implements HttpHandler {
        private final Path rootDir;

        public StaticFileHandler(Path rootDir) {
            this.rootDir = rootDir;
        }

        @Override
        public void handle(HttpExchange exchange) throws IOException {
            exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
            exchange.getResponseHeaders().set("X-Frame-Options", "SAMEORIGIN");
            exchange.getResponseHeaders().set("Referrer-Policy", "strict-origin-when-cross-origin");
            String origin = exchange.getRequestHeaders().getFirst("Origin");
            if (origin != null && !origin.isBlank() && ColdFlowApiHandler.isStaticCorsAllowed(exchange, origin)) {
                exchange.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
                exchange.getResponseHeaders().set("Vary", "Origin");
            } else if (!ConfigManager.isProductionMode() && origin == null) {
                exchange.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
            }
            exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, Range");

            String method = exchange.getRequestMethod().toUpperCase();
            if ("OPTIONS".equals(method)) {
                exchange.sendResponseHeaders(204, -1);
                exchange.close();
                return;
            }

            String pathStr = exchange.getRequestURI().getPath();
            if (pathStr == null || pathStr.equals("/") || pathStr.isEmpty()) {
                pathStr = "/index.html";
            }

            // Security: Prevent directory traversal
            String relative = pathStr.startsWith("/") ? pathStr.substring(1) : pathStr;
            Path resolved = rootDir.resolve(relative).normalize();
            if (!resolved.startsWith(rootDir) || !Files.exists(resolved) || Files.isDirectory(resolved)) {
                String notFound = "404 Not Found: " + pathStr;
                exchange.sendResponseHeaders(404, notFound.length());
                try (OutputStream os = exchange.getResponseBody()) {
                    os.write(notFound.getBytes());
                }
                return;
            }

            String filename = resolved.getFileName().toString();
            String contentType = getContentType(filename);
            exchange.getResponseHeaders().set("Content-Type", contentType);

            if ("sw.js".equalsIgnoreCase(filename)) {
                exchange.getResponseHeaders().set("Service-Worker-Allowed", "/");
                exchange.getResponseHeaders().set("Cache-Control", "no-cache, no-store, must-revalidate");
            } else if ("manifest.webmanifest".equalsIgnoreCase(filename) || "index.html".equalsIgnoreCase(filename)) {
                exchange.getResponseHeaders().set("Cache-Control", "no-cache, must-revalidate");
            } else if (filename.endsWith(".png") || filename.endsWith(".svg") || filename.endsWith(".ico")
                    || "three.min.js".equalsIgnoreCase(filename) || "OrbitControls.js".equalsIgnoreCase(filename)) {
                exchange.getResponseHeaders().set("Cache-Control", "public, max-age=86400");
            } else {
                exchange.getResponseHeaders().set("Cache-Control", "no-cache, must-revalidate");
            }

            byte[] bytes = Files.readAllBytes(resolved);
            if ("HEAD".equals(method)) {
                exchange.sendResponseHeaders(200, -1);
                exchange.close();
                return;
            }
            exchange.sendResponseHeaders(200, bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        }

        private String getContentType(String filename) {
            String lower = filename.toLowerCase();
            if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=UTF-8";
            if (lower.endsWith(".css")) return "text/css; charset=UTF-8";
            if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=UTF-8";
            if (lower.endsWith(".webmanifest")) return "application/manifest+json; charset=UTF-8";
            if (lower.endsWith(".json")) return "application/json; charset=UTF-8";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".ico")) return "image/x-icon";
            if (lower.endsWith(".woff2")) return "font/woff2";
            if (lower.endsWith(".glb") || lower.endsWith(".gltf")) return "model/gltf-binary";
            if (lower.endsWith(".bin")) return "application/octet-stream";
            return "application/octet-stream";
        }
    }
}
