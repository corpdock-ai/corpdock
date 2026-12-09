FROM python:3.12-slim

# Non-root sandbox user for isolated office & data execution
RUN useradd -m -s /bin/bash sandbox && \
    mkdir -p /workspace/uploads /workspace/outputs && \
    chown -R sandbox:sandbox /workspace

RUN pip install --no-cache-dir \
    pandas \
    openpyxl \
    python-docx \
    python-pptx \
    matplotlib \
    markitdown

USER sandbox
WORKDIR /workspace
CMD ["sleep", "infinity"]
