# AgentShield gateway (FastAPI) image.
#
# Build:  docker build -t agentshield-backend ./backend
# Run:    docker run -p 8700:8700 agentshield-backend
# Port 8700 is AgentShield's own port (chosen not to clash with common
# 8000/8080 services). Configuration comes from AGENTSHIELD_* variables,
# e.g. AGENTSHIELD_DATABASE_URL=postgresql+psycopg://user:pass@db:5432/agentshield

FROM python:3.11-slim

# PYTHONFAULTHANDLER: if native code ever crashes the process (SIGSEGV, exit
# code 139), print the Python stack of every thread to the container log so
# the crash can be diagnosed instead of the log just stopping.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONFAULTHANDLER=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Dependencies first so code changes do not invalidate this layer.
COPY requirements.txt .
RUN pip install -r requirements.txt

# Application code, policies, red-team suites and the demo agent.
COPY app ./app
COPY policies ./policies
COPY redteam ./redteam
COPY demo_agent ./demo_agent
COPY pyproject.toml .

# Run as an unprivileged user: a gateway that holds tool credentials should
# not run as root. It only needs to write its SQLite file (when no Postgres
# URL is given) and red-team reports.
RUN useradd --create-home --uid 10001 agentshield \
    && mkdir -p /app/data /app/redteam/reports \
    && chown -R agentshield:agentshield /app/data /app/redteam/reports
USER agentshield

ENV AGENTSHIELD_DATABASE_URL=sqlite:////app/data/agentshield.db

EXPOSE 8700

# slim images have no curl; use the Python standard library instead.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8700/v1/health', timeout=2).status == 200 else 1)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8700"]
