# index6 GPU優先ルート生成

単体生成・全マップ生成とも、WebGPU Compute Shaderで1m間隔の道路候補と
建物までの距離を先に計算します。48mの空間インデックスで近隣建物を絞り、
65,536点ずつ計算してGPUへの一度の投入量を制限します。

- 単体: ページで事前計算し、結果を各ルート生成Workerのsnapshotへ渡します。
- 全マップ: 各マップのNode WorkerがPuppeteerのChromiumを所有し、同じ
  GPUコードをlocalhostで実行します。画面を閉じてもバックグラウンドジョブは継続します。
- GPU結果: 道路判定、通過点選定、経路探索の建物距離コストに利用します。
  小数座標の衝突判定も、グリッドからの距離を差し引いた安全側の下限値が
  クリアランスを上回る場合に限り省略します。
- CPU: GLB読込・外形抽出、A*探索の制御、建物近傍の衝突判定、橋の高度制約、
  最終曲線の衝突・重複・橋通過検証、JSON生成を担当します。
- 精度: GPUのfloat32で道路の閾値近傍となる点はCPUの判定を使います。
  探索コストはfloat32の距離なので、同じ乱数でも従来と異なる安全な経路が
  選ばれる可能性があります。JSON形式と最終安全判定は従来のままです。

WebGPU非対応・GPUの起動/計算失敗・device loss・タイムアウト・1,600万点を
超える領域では、CPUへ自動切り替えします。ソフトウェアアダプターは通常拒否します。
画面とジョブのcompute情報に利用方式・切り替え理由を表示します。
WebGPUにはHTTPSまたはlocalhostなどのsecure contextが必要です。
全マップGPU計算には既存devDependencyのPuppeteerとそのChromiumが必要です。
システムやドライバーによってGPU選択・実行時間は異なります。

検証: `npm run check:route-gpu`（実GPUまたはテスト時のみ許可するソフトウェア
アダプターでのshader実行、CPUとの通過点一致、snapshot共有、CPU切り替え）、
`npm run check:route`、`node scripts/check_index6_browser.mjs`、
`npm run check:route-batch-real`。

変更前のroute直下20ファイルは
`../backups/route-before-gpu-20261014-003434/` にバックアップ済みです。
20ファイルすべてのSHA256一致を確認しました。
共有コード `../src/routeGenerator.js` のGPU処理はprepareSpatialを指定した
場合に有効になり、他の呼出元は従来のCPU処理を使用します。
