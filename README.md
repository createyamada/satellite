# 太陽系・衛星観測シミュレーター

## Render で公開

[Deploy to Render](https://render.com/deploy?repo=https://github.com/createyamada/satellite/tree/codex/render-ready)

Render で GitHub のリポジトリを接続し、Blueprint の内容を確認して作成します。手動の場合は New → Blueprint で `createyamada/satellite` の `codex/render-ready` ブランチと `render.yaml` を選択します。Docker、Singapore、Free、ヘルスチェック `/healthz` を設定済みです。追加の環境変数は不要です。以後の更新は手動デプロイです。

Free ではアクセスがないとスリープし、その間は更新処理も停止します。再起動時は同梱データから開始し、必要に応じて公開データを再取得します。地上局の座標は計算用にサーバーへ送信されます。

## ローカル起動

Windows PowerShell でプロジェクト直下から実行します。初回のみ Python 3.11 以降で仮想環境と依存ライブラリを用意します。

    python -m venv .venv
    .\.venv\Scripts\python.exe -m pip install -r requirements.txt

起動後に http://127.0.0.1:8010/ を開きます。停止は Ctrl+C です。

    .\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8010

tracker.py の単独起動も同じ FastAPI を使います（ポート8001）。Docker はポート8000です。
静的サーバーだけでは /api/state が使えません。データを更新するプロセスは1つだけ起動してください。

## 操作

- 日時指定は日本時間。指定時点で一時停止し、再生でその時刻から進みます。「現在時刻に戻る」で端末の時計に同期します。
- 地球を選び、右パネルをスクロールして衛星を選択します。「衛星と撮影範囲を見る」でその時点の対象へ視点を移します。
- 水色は選択衛星の軌道、緑青は地球自転を反映した地表軌跡です。表示分の先頭から約1周を241点で更新します。
- 東京駅付近を地上局の初期値としています。緯度は北正、経度は東正。標高欄はWGS84楕円体高（m）として計算します。北から東回りの方位角、仰角、斜距離を表示します。最低仰角以上で可視、緑線を表示します。地形・建物・大気差は含みません。
- オレンジの円は仮想カメラの全画角と高度から求めた直下撮影範囲。球面近似で地平線までに制限します。実機の撮影実績・姿勢・センサー仕様を示しません。日照は地球と太陽の見かけの円盤から本影・半影・日照を区別します。

## 計算とデータ

- orbits.py が UTC の指定時刻を受け、Skyfield で UT1・TT、極運動を扱い、[JPL DE440s](https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/de440s.bsp) から太陽・水星・金星・地球・月の中心と、火星から海王星までの各惑星系の重心を求めます。表示は太陽中心の黄道J2000幾何座標です。月の距離・天体半径・衛星記号は表示用スケールです。sim.wasm は重力グリッド用の質量の取得に使います。
- 惑星・衛星・地球の向きは同じAPI応答の時刻で一括更新します。衛星マーカーにマウスを合わせると、選択を変えずにその時刻の位置・速度・日照状態が表示されます。
- tracker.py は CelesTrak の OMM JSON を4時間ごとに確認します。public/omm.json と public/tle.json から元期の新しい有効な要素を選びます。過去の全履歴はありません。対象追加は IDS に NORAD 番号を追加します。
- IERS finals2000A.all は24時間経過後に更新を試み、取得失敗時は保存済みの表を使用します。予測値を含みます。時刻指定は UTC 2000〜2099年。表の範囲外では近似表示です。
- 標準の SGP4 は元期から±3日超で警告、±14日超で当該衛星を非表示にします。これらは表示上の目安であり精度保証ではありません。選択衛星の比較用 DOP853 は元期±3日以内で、元期の SGP4 状態を初期値に地球中心重力・J2・太陽と月の差分重力を積分します。大気抵抗・放射圧・機動は含みません。数値積分の許容誤差は実測との誤差を意味しません。
- public/observatory.js は表示時刻とAPI更新、public/satellites.js は3D描画と衛星情報、public/app.js はシーンと操作を管理します。

計算テストは次のコマンドで実行します。

    .\.venv\Scripts\python.exe -m unittest -v
