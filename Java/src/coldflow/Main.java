package coldflow;

public class Main {

    public static void main(String[] args) {
        System.out.println("==========================================");
        System.out.println("        COLDFlow Warehouse System");
        System.out.println("==========================================");

        FreezerZone freezer = new FreezerZone();
        ChillerZone chiller = new ChillerZone();
        AmbientZone ambient = new AmbientZone();

        StorageZone zone;
        zone = freezer;
        System.out.println("\nRuntime Polymorphism: " + zone.getZoneName());
        zone = chiller;
        System.out.println("Runtime Polymorphism: " + zone.getZoneName());
        zone = ambient;
        System.out.println("Runtime Polymorphism: " + zone.getZoneName());

        TemperatureControl temperatureControl = freezer;
        InventoryAware inventoryAware = freezer;
        System.out.println("\n===== HYBRID INHERITANCE DEMO =====");
        System.out.println("Temperature Control Interface: " + temperatureControl.isTemperatureSafe());
        inventoryAware.displayInventoryStatus();

        System.out.println("\n===== LOADING INVENTORY FROM SUPABASE =====");
        InventoryManager inventory = new InventoryManager();

        System.out.println("\n===== INITIAL INVENTORY =====");
        inventory.displayInventory();
        System.out.println("\nTotal batches loaded: " + inventory.getBatchCount());

        String envPort = System.getenv("PORT");
        int port = ConfigManager.getInt("COLDFLOW_SERVER_PORT", coldflow.server.ColdFlowServer.DEFAULT_PORT);
        if (envPort != null && !envPort.isBlank()) {
            try {
                port = Integer.parseInt(envPort.trim());
            } catch (NumberFormatException ignored) {}
        }
        String host = ConfigManager.get("COLDFLOW_SERVER_HOST", null);
        boolean launchSwing = false;

        for (String arg : args) {
            if ("--swing".equalsIgnoreCase(arg)) {
                launchSwing = true;
            } else if ("--remote".equalsIgnoreCase(arg)) {
                host = "0.0.0.0";
            } else if (arg.startsWith("--port=")) {
                try {
                    port = Integer.parseInt(arg.substring(7));
                } catch (NumberFormatException ignored) {}
            } else if (arg.startsWith("--host=")) {
                host = arg.substring(7).trim();
            }
        }

        try {
            coldflow.server.ColdFlowServer server =
                    new coldflow.server.ColdFlowServer(host, port, freezer, chiller, ambient, inventory);
            server.start();
        } catch (Exception ex) {
            System.err.println("Failed to start ColdFlow Server: " + ex.getMessage());
            ex.printStackTrace();
            System.exit(1);
        }

        if (launchSwing) {
            javax.swing.SwingUtilities.invokeLater(() -> {
                Dashboard dashboard = new Dashboard(freezer, chiller, ambient, inventory);
                dashboard.setVisible(true);
            });
            System.out.println("COLDFlow Swing dashboard started.");
        }

        try {
            Thread.currentThread().join();
        } catch (InterruptedException e) {
            System.out.println("ColdFlow main process exiting.");
        }
    }
}
