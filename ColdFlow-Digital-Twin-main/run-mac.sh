#!/usr/bin/env bash
# ==============================================================================
# ColdFlow - Unified 3D Digital Twin Master Launcher & Supervisor (macOS / Linux)
# ==============================================================================
# 1. Validates Java & Database configuration
# 2. Compiles Java source files with PostgreSQL JDBC & Gson libraries
# 3. Boots the ColdFlow Unified Backend (HTTP Port 8080)
# 4. Awaits health check readiness
# 5. Opens the 3D Digital Twin in the default browser
# 6. Supervises the process: clean shutdown on Ctrl+C (zero orphaned processes)
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================================="
echo "  COLDFLOW: SMART COLD-CHAIN WAREHOUSE 3D DIGITAL TWIN   "
echo "=========================================================="

# 1. Load .env if present
if [ -f "$SCRIPT_DIR/.env" ]; then
    echo "[1/5] Loading configuration from .env..."
    set -a
    # shellcheck disable=SC1091
    source "$SCRIPT_DIR/.env"
    set +a
else
    echo "[1/5] .env not found; using non-secret default database host/port/name..."
    export COLDFLOW_DB_HOST="${COLDFLOW_DB_HOST:-aws-0-ap-south-1.pooler.supabase.com}"
    export COLDFLOW_DB_PORT="${COLDFLOW_DB_PORT:-5432}"
    export COLDFLOW_DB_NAME="${COLDFLOW_DB_NAME:-postgres}"
fi

if [ -z "${COLDFLOW_DB_USER:-}" ] || [ -z "${COLDFLOW_DB_PASSWORD:-}" ]; then
    echo "ERROR: COLDFLOW_DB_USER or COLDFLOW_DB_PASSWORD is missing."
    echo "       Please create a .env file in $SCRIPT_DIR (see .env.example) before running ColdFlow."
    exit 1
fi

# 2. Compile Java sources
echo "[2/5] Compiling ColdFlow Java Core & Unified Server..."
mkdir -p bin
CP="Java/lib/postgresql-42.7.14.jar:Java/lib/gson-2.10.1.jar"
# shellcheck disable=SC2046
javac -d bin -cp "$CP" $(find Java/src -name "*.java")
echo "      Compilation successful."

# 3. Kill any stale process on port 8080
lsof -ti :8080 | xargs kill -9 2>/dev/null || true

# 4. Start ColdFlow Backend Process
echo "[3/5] Starting ColdFlow Unified Backend Server on port 8080..."
RUN_CP="bin:Java/lib/postgresql-42.7.14.jar:Java/lib/gson-2.10.1.jar"
java -cp "$RUN_CP" coldflow.Main &
JAVA_PID=$!

cleanup() {
    echo ""
    echo "[Supervisor] Initiating clean shutdown of Java backend (PID: $JAVA_PID)..."
    curl -s -X POST http://127.0.0.1:8080/api/shutdown >/dev/null 2>&1 || true
    sleep 0.5
    kill $JAVA_PID 2>/dev/null || true
    echo "[Supervisor] ColdFlow system shutdown complete. No orphaned processes remain."
    exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 5. Await Server Health Check
echo "[4/5] Awaiting Server Readiness on http://127.0.0.1:8080/api/health..."
READY=false
for i in {1..30}; do
    sleep 0.5
    if curl -s -m 2 http://127.0.0.1:8080/api/health 2>/dev/null | grep -q "ONLINE"; then
        READY=true
        break
    fi
done

if [ "$READY" = false ]; then
    echo "ERROR: ColdFlow server failed to start within timeout."
    kill $JAVA_PID 2>/dev/null || true
    exit 1
fi
echo "      Server is ONLINE and ready."

# 6. Open Web Application
echo "[5/5] Launching ColdFlow Warehouse Management in browser..."
if [[ "$OSTYPE" == "darwin"* ]]; then
    open "http://127.0.0.1:8080/"
elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://127.0.0.1:8080/"
else
    echo "Please open http://127.0.0.1:8080/ in your web browser."
fi

echo "=========================================================="
echo "  ColdFlow is running at http://127.0.0.1:8080/"
echo "  Press Ctrl+C to stop the server."
echo "=========================================================="

wait $JAVA_PID
