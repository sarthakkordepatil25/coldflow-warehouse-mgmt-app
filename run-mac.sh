#!/usr/bin/env bash
# ==============================================================================
# ColdFlow - Unified 3D Digital Twin Master Launcher & Supervisor (macOS / Linux)
# ==============================================================================
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================================="
echo "  COLDFLOW: SMART COLD-CHAIN WAREHOUSE 3D DIGITAL TWIN   "
echo "=========================================================="

# 1. Load .env if present (never hardcode database passwords in scripts)
if [ -f "$SCRIPT_DIR/.env" ]; then
    echo "[1/5] Loading configuration from .env..."
    set -a
    # shellcheck disable=SC1091
    source "$SCRIPT_DIR/.env"
    set +a
else
    echo "[1/5] .env not found; using non-secret database defaults..."
    export COLDFLOW_DB_HOST="${COLDFLOW_DB_HOST:-aws-0-ap-south-1.pooler.supabase.com}"
    export COLDFLOW_DB_PORT="${COLDFLOW_DB_PORT:-5432}"
    export COLDFLOW_DB_NAME="${COLDFLOW_DB_NAME:-postgres}"
    export COLDFLOW_DB_SSLMODE="${COLDFLOW_DB_SSLMODE:-require}"
fi

if [ -z "${COLDFLOW_DB_PASSWORD:-}" ]; then
    echo "ERROR: COLDFLOW_DB_PASSWORD is missing."
    echo "       Please create a .env file in $SCRIPT_DIR (copy .env.example to .env and set COLDFLOW_DB_USER and COLDFLOW_DB_PASSWORD)."
    exit 1
fi

export COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN="${COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN:-true}"
PORT_NUM="${COLDFLOW_SERVER_PORT:-8080}"

# 2. Compile Java sources
echo "[2/5] Compiling ColdFlow Java Core & Unified Server..."
mkdir -p bin
CP="Java/lib/postgresql-42.7.14.jar:Java/lib/gson-2.10.1.jar"
# shellcheck disable=SC2046
javac -d bin -cp "$CP" $(find Java/src -name "*.java")
echo "      Compilation successful."

# 3. Kill any stale process on configured port
lsof -ti :"$PORT_NUM" | xargs kill -9 2>/dev/null || true

# 4. Start ColdFlow Backend Process
echo "[3/5] Starting ColdFlow Unified Backend Server on port $PORT_NUM..."
RUN_CP="bin:Java/lib/postgresql-42.7.14.jar:Java/lib/gson-2.10.1.jar"
java -cp "$RUN_CP" coldflow.Main &
JAVA_PID=$!

cleanup() {
    echo ""
    echo "[Supervisor] Initiating clean shutdown of Java backend (PID: $JAVA_PID)..."
    curl -s -X POST "http://127.0.0.1:$PORT_NUM/api/shutdown" >/dev/null 2>&1 || true
    sleep 0.5
    kill $JAVA_PID 2>/dev/null || true
    echo "[Supervisor] ColdFlow system shutdown complete. No orphaned processes remain."
    exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 5. Await Server Health Check
echo "[4/5] Awaiting Server Readiness on http://127.0.0.1:$PORT_NUM/api/health..."
READY=false
for i in {1..30}; do
    sleep 0.5
    if curl -s -m 2 "http://127.0.0.1:$PORT_NUM/api/health" 2>/dev/null | grep -q "ONLINE"; then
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
    open "http://127.0.0.1:$PORT_NUM/"
elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://127.0.0.1:$PORT_NUM/"
else
    echo "Please open http://127.0.0.1:$PORT_NUM/ in your web browser."
fi

echo "=========================================================="
echo "  ColdFlow is running at http://127.0.0.1:$PORT_NUM/"
echo "  Press Ctrl+C to stop the server."
echo "=========================================================="

wait $JAVA_PID
