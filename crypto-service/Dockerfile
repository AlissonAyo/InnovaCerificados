# Servicio criptográfico de LABORATORIO: SoftHSM2 (PKCS#11), PKI de pruebas, TSA RFC 3161 (openssl ts)
# y firma PAdES con pyHanko. En producción el HSM, la CA y la TSA son externos y reconocidos.
FROM python:3.12-slim-bookworm
RUN apt-get update \
 && apt-get install -y --no-install-recommends softhsm2 opensc openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ app/
RUN useradd --system --uid 10001 cripto && mkdir -p /data && chown cripto /data
USER cripto
ENV SOFTHSM2_CONF=/data/softhsm2.conf PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "-m", "app.servidor"]
