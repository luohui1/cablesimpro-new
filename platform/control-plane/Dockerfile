FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/app
WORKDIR /app
COPY platform/control-plane/pyproject.toml platform/control-plane/README.md ./platform/control-plane/
COPY platform/control-plane/control_plane ./platform/control-plane/control_plane
COPY platform/control-plane/migrations ./platform/control-plane/migrations
COPY platform/control-plane/alembic.ini ./platform/control-plane/alembic.ini
COPY backend/requirements.txt ./backend/requirements.txt
COPY backend ./backend
COPY plugins ./plugins
COPY cablesim_sdk ./cablesim_sdk
COPY plugin-spec ./plugin-spec
RUN pip install --no-cache-dir -r backend/requirements.txt && pip install --no-cache-dir ./platform/control-plane
WORKDIR /app/platform/control-plane
EXPOSE 8300
CMD ["uvicorn", "control_plane.app:app", "--host", "0.0.0.0", "--port", "8300"]
