# Pythonの軽量イメージをベースに
FROM python:3.11-slim

# 環境変数設定（UTF-8など）
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1

# 作業ディレクトリを作成
WORKDIR /app

# 依存ファイルのコピーとインストール
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# ソースコードと静的ファイルをコピー
COPY --chown=10001:10001 main.py tracker.py orbits.py de440s.bsp finals2000A.all ./
COPY --chown=10001:10001 public/ ./public/
RUN chown 10001:10001 /app /app/public
USER 10001:10001

# ポート開放（Render.comでは自動認識されるが明示すると安全）
EXPOSE 8000

# アプリ起動（main.py内の `app` を参照）
CMD ["sh", "-c", "exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --no-access-log"]
