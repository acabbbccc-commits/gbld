# Windows portable EXE ビルド手順と記録

## 2026-10-18 — EXE・APKの個別／同時ビルド

共通手順は [HOW_TO_BUILD.md](HOW_TO_BUILD.md) を参照してください。
`npm run dist:win` はランチャーを再コンパイルして本書の指定出力先へEXEを作成します。
`npm run dist:apk` はCapacitorのAndroid APKのみ、`npm run dist:all` はEXEとAPKの両方を作成します。

## 2026-10-16 — 本文整合性レビュー（今回）

現行の入口・配布入力と文書本文を再照合しました。パッチ適用状態は [PATCHFILES.md](PATCHFILES.md) を参照してください。

src配下の全JavaScriptの構文検査、Boss D・Boss FのNode検査、歩兵GLB資産検査は今回成功しました。検査結果の全体記録は [SPEC.md](SPEC.md) の最新レビュー節を参照してください。 今回はビルド・ブラウザー・Electron・EXEを再実行していません。前節までのビルド成功は各実行時の記録です。

## 指定コマンドと出力先を優先する

このリポジトリで EXE を作成するときは、次のコマンドを優先して実行してください。

```powershell
npm run build; if ($LASTEXITCODE -eq 0) { npx electron-builder --win portable --config.directories.output=release-exe }
```

Output directory: release-exe

この出力先に既存ファイルや一時フォルダーがあり、ビルドが失敗した場合は、別の場所へ勝手に切り替えず、エラーを報告してください。別の出力先を使うのは、ユーザーが明示的に指定した場合に限ります。

上の1行コマンドは、`tools/portable/PortableAclLauncher.exe`がすでにコンパイル済みの場合に使えるパッケージ化コマンドです。初回、ランチャーソース変更後、またはランチャーEXEが存在しない場合は、下記「単一portable版の再現手順」の2と3を必ず先に実行してください。

## 単一portable版の再現手順（ACL修復ランチャー付き）

Windows 11 `10.0.26300` など、ElectronのRenderer/GPU sandboxがアプリフォルダーのACLを検査する環境では、electron-builder標準のportable EXEだけでは起動時に灰色画面または `0x80000003` になることがあります。このプロジェクトでは、portableが一時フォルダーへ展開した直後にACLを修復してからElectron本体を起動するランチャーを、portable内部のメインEXEとして使います。

この方式では、次の3点とpackage.jsonのafterPack設定が必要です。ファイル不足の場合はコンパイルまたはafterPackで失敗します。フック設定を外した場合は通常のElectron本体がメインEXEになります。

| ファイル | 役割 |
| --- | --- |
| `tools/portable/PortableAclLauncher.cs` | 展開先へAppContainer用の読み取り・実行権限を付与し、Electron本体を待機起動するソース |
| `tools/portable/PortableAclLauncher.exe` | 上記C#ソースを.NET FrameworkのC#コンパイラーでコンパイルしたランチャー |
| `scripts/electron_after_pack.cjs` | electron-builderの`afterPack`で、Electron本体を`Aerial-Assault-core.exe`へ変更し、ランチャーを`Aerial-Assault.exe`へ配置するフック |

### 1. 前提ファイルを確認する

プロジェクトルート（`C:\Users\USERNAME\gbld`）で実行します。

Windows x64、PowerShell、Node.jsとnpm、.NET Framework 4.xの実行環境とC#コンパイラーが必要です。成功時のバージョンはNode.js `22.19.0`、npm `10.9.3`、Electron `44.7.2`、electron-builder `26.15.3`です。package-lock.jsonもソースと一緒に保管し、初回の依存導入は次で行います（ダウンロード用のネット接続が必要です）。

```powershell
Set-Location -LiteralPath 'C:\Users\USERNAME\gbld'
$ErrorActionPreference = 'Stop'
npm ci
if ($LASTEXITCODE -ne 0) { throw '依存パッケージの導入に失敗しました' }
```

既存EXEとゲームを閉じてからビルドしてください。同名portableは上書きされ、win-unpackedは再生成されます。保存したい旧版はビルド前にoldへ退避します。出力先とTEMPに展開用の空き容量、書き込み権限が必要です。別PCでは上のソース配置パスのみ実際の場所へ読み替えます。

```powershell
Test-Path .\tools\portable\PortableAclLauncher.cs
Test-Path .\scripts\electron_after_pack.cjs
$hookConfigured = Select-String -Path .\package.json -Pattern '"afterPack"\s*:\s*"scripts/electron_after_pack.cjs"' -Quiet
if (-not $hookConfigured) { throw 'package.jsonにafterPackフックが設定されていません' }
$hookConfigured
```

最初の2つと最後の`$hookConfigured`がすべて`True`になる必要があります。`package.json`の`build`設定には、次の設定が必要です。

```json
"afterPack": "scripts/electron_after_pack.cjs"
```

`scripts/electron_after_pack.cjs`は、パッケージ後の`win-unpacked\Aerial-Assault.exe`を`Aerial-Assault-core.exe`へリネームし、`tools/portable/PortableAclLauncher.exe`を`Aerial-Assault.exe`としてコピーします。`productFilename`を使っているため、製品名を変更した場合はランチャー側の検索名も同時に変更してください。

成功時のbuild設定は`asar: false`、`win.executableName: "Aerial-Assault"`、`win.signAndEditExecutable: false`です。filesにはelectron、dist、package.jsonを含め、`dist/assets/offline-assets.js`はElectron配布から除外します。名前やasar・署名設定を変更した構成は今回の確認対象ではありません。フックはportable限定ではなくWindowsのパッケージ全体へ適用されます。

### 2. ランチャーを毎回コンパイルする

リポジトリに.NET SDKは必要ありません。Windows標準の.NET Frameworkに含まれるC#コンパイラーを使います。x64環境では`Framework64`を優先し、見つからない場合は`Framework`へフォールバックします。

```powershell
New-Item -ItemType Directory -Force -Path .\tools\portable | Out-Null
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
  $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) { throw 'Windows標準の.NET Framework csc.exeが見つかりません' }
& $csc /nologo /target:winexe /out:'.\tools\portable\PortableAclLauncher.exe' '.\tools\portable\PortableAclLauncher.cs'
if ($LASTEXITCODE -ne 0) { throw 'PortableAclLauncher.exe のコンパイルに失敗しました' }
$launcher = Get-Item .\tools\portable\PortableAclLauncher.exe -ErrorAction Stop
if ($launcher.Length -lt 1000) { throw 'PortableAclLauncher.exeが空または不完全です' }
$launcher | Select-Object FullName,Length,LastWriteTime
```

コンパイルされた`PortableAclLauncher.exe`が存在しない状態でelectron-builderを実行すると、`afterPack`フックが失敗するようにしています。古いランチャーを誤って使わないため、ソースを変更した場合は必ずこのコンパイルを先に行います。

### 3. distを再生成して単一portableを作る

次のコマンドをプロジェクトルートで、そのまま順番に実行します。

```powershell
npm run build
if ($LASTEXITCODE -ne 0) { throw 'distのビルドに失敗したためEXE化を中止しました' }

npx electron-builder --win portable --config.directories.output=release-exe
if ($LASTEXITCODE -ne 0) { throw 'portable EXEの生成に失敗しました' }
```

または、既定の指定コマンドとランチャーのコンパイルをまとめて実行します。

```powershell
New-Item -ItemType Directory -Force -Path .\tools\portable | Out-Null
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) {
  $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc)) { throw 'Windows標準の.NET Framework csc.exeが見つかりません' }
& $csc /nologo /target:winexe /out:'.\tools\portable\PortableAclLauncher.exe' '.\tools\portable\PortableAclLauncher.cs'
if ($LASTEXITCODE -eq 0) {
  npm run build
}
if ($LASTEXITCODE -eq 0) {
  npx electron-builder --win portable --config.directories.output=release-exe
}
if ($LASTEXITCODE -ne 0) { throw '単一portable版の生成に失敗しました' }
```

生成物は次のファイルです。

```text
release-exe\Aerial-Assault-1.0.0-portable.exe
```

`old`フォルダーは旧EXEの保管場所であり、ビルド入力には使いません。新しいportableは必ず上記出力先で生成し、旧版を残す必要がある場合だけ、生成後に手動で`old`へコピーします。

### 4. portable内部の構成を確認する

ビルド直後の`win-unpacked`は、通常のElectron本体ではなく、ランチャーがメインEXEになっている必要があります。

```powershell
$unpacked = 'release-exe\win-unpacked'
$launcherInPackage = Get-Item "$unpacked\Aerial-Assault.exe" -ErrorAction Stop
$electronCore = Get-Item "$unpacked\Aerial-Assault-core.exe" -ErrorAction Stop
if ($launcherInPackage.Length -lt 1000) { throw 'パッケージ内のAerial-Assault.exeが不完全です' }
if ($electronCore.Length -lt 100000000) { throw 'パッケージ内のAerial-Assault-core.exeがElectron本体ではありません' }
$launcherInPackage | Select-Object FullName,Length,LastWriteTime
$electronCore | Select-Object FullName,Length,LastWriteTime
```

サイズは目安です。ランチャーの取り違えはハッシュでも確認します。

```powershell
$sourceHash = (Get-FileHash '.\tools\portable\PortableAclLauncher.exe' -Algorithm SHA256).Hash
$packageHash = (Get-FileHash "$unpacked\Aerial-Assault.exe" -Algorithm SHA256).Hash
if ($sourceHash -ne $packageHash) { throw 'ランチャーがパッケージに反映されていません' }
$releaseExe = Get-Item 'release-exe\Aerial-Assault-1.0.0-portable.exe' -ErrorAction Stop
$releaseExe | Select-Object FullName,Length,LastWriteTime
Get-FileHash -LiteralPath $releaseExe.FullName -Algorithm SHA256
```

バージョン1.0.0での生成名です。package.jsonのversionを変更した場合、生成名と確認コマンドのバージョン部分も変更します。2026-10-16の成功時はportableが297,868,326バイトでした。サイズやハッシュの一致だけでは起動成功とは扱いません。

期待される構成は次のとおりです。

```text
win-unpacked\Aerial-Assault.exe       ・・・PortableAclLauncher.exeのコピー
win-unpacked\Aerial-Assault-core.exe ・・・Electron本体（約245MB）
win-unpacked\resources\              ・・・distを含むゲーム資産
```

### 5. portable起動時の処理

単一portableをダブルクリックすると、electron-builderのportable stubが内部資産を`%TEMP%`配下へ展開します。その後、次の順番で処理されます。

1. 展開先の`Aerial-Assault.exe`（ACL修復ランチャー）が起動する。
2. ランチャーが展開先全体へ次の権限を再帰的に追加する。

   ```text
   S-1-15-2-1:(OI)(CI)(RX)
   S-1-15-2-2:(OI)(CI)(RX)
   ```

3. ランチャーが`Aerial-Assault-core.exe`を`--no-sandbox --disable-gpu`付きで起動する。
4. ランチャーはElectron本体が終了するまで待機する。待機しないとportable stubが一時展開フォルダーを削除してしまうため、`WaitForExit()`は削除しない。
5. Electron本体の終了後、portable stubが一時展開フォルダーを削除する。

ACL付与と`--no-sandbox --disable-gpu`を併用した構成で起動を確認しています。ACLだけの効果や、DLL再配置エラーの具体的な原因を確定したものではありません。ランチャーはicaclsの終了コードを判定せず、例外が起きてもElectron起動を続けます。そのため「ACL修復を試行する」が正確であり、画面が表示されたことだけではACL修復成功を証明できません。確認する場合は実際の展開先に対して`icacls.exe '展開先の絶対パス'`を実行します。TEMP全体やユーザーフォルダー全体の権限変更はこの手順には含みません。

electron/main.cjsにも同じ2つのappendSwitchと`sandbox: false`があります。ACLだけの比較実験を行うには、ランチャーだけでなくこの設定も見直す必要があります。成功構成を再現するときは維持してください。`--no-sandbox`は全プロセスのsandboxを無効化するため、外部の信頼できないページを読み込ませる用途への変更は別途検証が必要です。

ランチャーは呼び出し元の引数をElectronへ転送しません。portableへremote-debugging等を渡しても反映されません。また、展開先パス末尾のバックスラッシュの引用処理とicaclsの成否は未検証点です。完全に同じEXEバイト列の再生成や別PCでの起動を保証する手順ではなく、確認済み構成での再ビルド手順です。

### 6. 起動確認

ファイルの存在だけでなく、実際にゲーム画面まで進むことを確認します。

```powershell
$portable = 'release-exe\Aerial-Assault-1.0.0-portable.exe'
$portableProcess = Start-Process -FilePath $portable -WorkingDirectory 'release-exe' -PassThru
Start-Sleep -Seconds 15
Get-Process -Id $portableProcess.Id -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,Responding,MainWindowTitle
```

起動後、次の状態を確認します。

- ウィンドウタイトルが`AERIAL ASSAULT`になる
- 灰色画面のままにならない
- `SELECT STAGE AND ROUTE`が表示される
- `SHIBUYA`、`GLB · ORIGINAL`、保存済みルートが表示される
- ステージ選択または`EASY`でゲームを開始できる

プロセス確認だけを行う場合は、次を使います。

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match 'Aerial-Assault' } |
  Select-Object ProcessId,ParentProcessId,Name,CommandLine
```

portable stubは元のEXE配置場所で動き、`Aerial-Assault.exe`と`Aerial-Assault-core.exe`はTEMPの展開先で動きます。stub自身のMainWindowTitleが空でも異常とは限りません。15秒は確認開始の目安で、展開・ロード時間はPCによって変わります。画面確認後にゲームを閉じ、関連プロセスと一時展開フォルダーの終了・削除も確認します。

単一配布の確認には、完成portableだけを別の空フォルダーへコピーし、そのコピーから起動してください。win-unpackedやソース、distを横に置く必要はありません。セーブはAPPDATA配下のAerial Assault Playerへ保存されるため、単一EXEでも実行時にTEMPとAPPDATAを使用します。

2026-10-16の確認済み範囲は、単一portableの生成、TEMPからのElectron起動、ステージ選択画面と渋谷GLB・ルート一覧の表示、終了後の関連プロセス消失です。EASYでの実プレイ、別フォルダーへの単体コピー起動、別PCでの起動、ACLだけでの起動はこの記録では未確認です。ビルド失敗時に残った古いEXEを新しい成功品と取り違えないでください。

## 現行ビルド（2026-10-15 ソース照合）

2026-10-15にPatch28（通常の敵ヘリ撃破によるAMO補給）とPatch29（ボスチェイス中の雑魚ヘリ増援）を含む `npm run build` が成功しました。portable EXEはこの確認では再生成していません。各パッチの適用状態と解除方法は [PATCHFILES.md](PATCHFILES.md) を参照してください。

2026-10-15の出力更新記録: Boss G削除時は、通常ビルドと同じRollup設定で`dist/assets/aerial-assault.js`だけを再生成し、出力JSの構文を確認しました。この段階では`npm run build`によるdist全体の再生成や地図・ルートの再コピーは行っていません。同日の後続のPatch18削除記録には、`npm run build`成功と通常バンドルの依存確認を記載しています。各作業の検証範囲は [PATCHFILES.md](PATCHFILES.md) の対応する2026-10-15節を参照してください。EXEは再パッケージ化しておらず、既存EXEへこれらの変更が反映されたとは扱いません。今回のMarkdown更新ではビルド・EXE生成は再実行していません。

npm run build は正式なindex.html / src/main.jsからdistを再生成します。本体の出力は次のとおりです。追加資産の検証・同梱条件はscripts/build.mjsに従い、Electronのパッケージ設定はdist全体を含みます。

| 出力 | 同梱条件 |
| --- | --- |
| index.html / assets/aerial-assault.js | 正式入口から生成 |
| shibuya.glb / shinjuku.glb / daiba_building.glb / daiba_bridge.glb / shibuya_panels.json | すべて必須。元ファイルがない場合はビルド失敗 |
| route_shibuya.json / route_shinjuku.json / daiba_route.json / route.json | 存在するファイルだけコピー |
| artifacts/routes-gpu/都市別固定名JSON | 存在するファイルだけ同じ相対位置へコピー |
| 都市別YYYYMMDDHHmmss.json（直下・artifacts/routes-gpu） | route/routeFiles.jsで列挙して同じ相対位置へコピー |
| route-files.json | 上記日時付きファイルの一覧を毎回生成 |

直下の保存済みデータは渋谷4本（Auto Route 1 / 2 / 4 / 5）、新宿5本、台場5本で、いずれも各4停止地点です。artifacts/routes-gpuの固定名JSONには渋谷14本・新宿15本・台場20本（各8停止地点）、20261014154453付きJSONには渋谷2本・新宿3本・台場4本（各8停止地点）があります。現行の保存ファイルを列挙した収録ルート数は渋谷33本・新宿39本・台場51本、合計123本です（ゲームでの全件切替は今回未検証）。渋谷はJSON/GLBを選択でき、JSONが初期値です。新宿・台場はGLBです。JSONも元GLBの写真・UV・材質を保持します。旧route.jsonは渋谷の都市別ファイルが404のときだけ使います。

全範囲JSONを再生成する場合は、プロジェクトルートで次を順に実行します。形状変換器はplateau_destruct_demo/source_shibuya/shibuya.glbを読み、写真復元は直下のshibuya.glbを読むため、両GLBが同じ内容である必要があります。復元スクリプトはsourceSha256を照合します。正式GLBは置き換えません。

```powershell
python plateau_destruct_demo/convert_shibuya_glb.py --limit 758 --output shibuya_panels.json --report plateau_destruct_demo/shibuya_full_conversion_report.json
python plateau_destruct_demo/restore_panel_textures.py
python plateau_destruct_demo/check_shibuya_data.py --full
npm run build
```

convert_shibuya_glb.pyだけでは写真・UV・材質は復元されません。restore_panel_textures.pyが既存の面IDを維持して元画像をJSONへ埋め込みます。通常のnpm run buildは変換・写真復元を実行せず、生成済みJSONをコピーします。

ビルド後のゲームは `node scripts/serve_game.mjs 5173` でローカル配信し、[http://127.0.0.1:5173/](http://127.0.0.1:5173/) を開きます。形式切替・全ルート・写真とUV・単面/範囲破壊後の材質対応等の検査は `node scripts/check_map_formats.mjs` です。

ゲームHTMLは開発時にmain.jsをES moduleとして読み、配布HTMLではRollupのIIFEを読みます。ルート生成用index3.html / index4.html / index5.html / route配下と、resource配下の資料・ツールは通常distへ含めません。ルートを保存し直した場合はEXE作成前に再ビルドが必要です。Electronはassault://game/の独自プロトコルを通じてdistだけを配信し、JSONとGLBの相対取得を有効にします。

## 動作確認手順

1. ブラウザーを使わない事前検査として `npm run check:route` を実行し、都市別保存・読込と生成画面の状態・Worker処理を確認します。旧形式互換の検査として `node scripts/check_multiple_routes.mjs`、`node scripts/check_route_retracing.mjs`、`node scripts/check_stage_loading.mjs` を実行します。
2. `npm run build` を実行します。distは毎回再生成されます。
3. `npm run check:spawns`、`npm run check:missiles` は既存distを配信してPuppeteerで検査します。各コマンドにビルド処理はなく、実行可能なPuppeteerのChromeが必要です。配置監査はGLB版が既定で、JSON版は `node scripts/check_spawns.js --json` を使います。街灯・信号機の期待値は現行ルートの配置設定に従います。配置・地図検査ではソフトウェア描画の負荷を避けて連続描画を停止し、実ブラウザーの実行確認と分けています。
4. 手動のゲーム確認はSPEC.mdに従ってdistをHTTP配信し、再ビルド後はページを更新します。
5. `npm run electron:dev` でビルド後のElectron版を起動します。Electronの実行バイナリが必要です。
6. portable EXE作成は本書冒頭の指定コマンド・出力先を使います。package.jsonの生成名は `Aerial-Assault-1.0.0-portable.exe` です。対象Windows上で起動・プレイ・保存を確認します。

## 過去の確認記録（2026-10-10）

JSON/GLB互換対応ではnpm run build、全範囲JSONの形状保持、check_map_formats、両形式のcheck_spawnsを実行して成功しました。各形式で3ルート・各難易度の敵配置と武器・破壊を確認しています。Electron起動・portable生成は行っていません。以下は以前の文書照合時の記録です。

ソース・package.json・ビルド設定と出力対象を照合し、上記のブラウザーを使わない3件のチェックは成功しました。複数ルート検査はNode環境のlocalStorage不在を警告しますが、検査は成功しています。

## 初期文書整理時の確認状況（2026-10-11）

2026-10-11の文書更新ではソースと保存データを照合し、check_multiple_routes.mjs、check_route_retracing.mjs、check_stage_loading.mjsを再実行して成功しました。複数ルート検査のlocalStorage不在警告はNode環境によるものです。ブラウザー、ビルド、Electron、EXEの再検証は行っていません。

作業環境に `node_modules/electron/dist/electron.exe` はありません。過去にElectron sandboxのACL関連エラーが記録されています。通常のElectron起動確認ではエラーを記録し、任意のsandbox無効化や出力先変更で回避しないでください。単一portable版だけは、上記「ACL修復ランチャー付き」の手順で再現可能な回避策を明示的に組み込みます。別の出力先を使うのは、ユーザーが明示的に指定した場合に限ります。

## 2026-10-11 — 既存EXEの性能確認とログ取得終了

ユーザーの実機確認ではパーティクルのエフェクトがFPS低下の原因で、既存EXEではFPS低下がほとんど発生しませんでした。この結果を受け、ゲーム起動時のFPSログ取得・自動ダウンロードを停止します。GLBがJSONより軽い傾向という確認も踏まえ、両形式を今後のエフェクト追加・モバイル対応の開発対象として維持します。

今回のソース変更を配布EXEへ反映するには、本書冒頭の指定手順で再パッケージ化する必要があります。上記はユーザーが確認した既存EXEの記録で、今回変更後のEXEを新規生成・再計測した結果ではありません。

ログ停止後の `npm run build` は成功しています。Codex内ブラウザー `http://127.0.0.1:4186/` で両地図形式の開始・飛行・ロケット発射・スコア更新・一時停止を確認しました。`node scripts/check_performance_log.mjs` でも両形式のEASY開始から31秒間、自動ログダウンロードと保存値の更新がないことを確認しています。

## 保存領域

開発版はAerial Assault Dev、配布版はAerial Assault PlayerをappData配下のuserData / sessionDataとして使用します。難易度解放とHelp設定を保存し、旧版選択の保存値は参照しません。ブラウザーの保存はオリジンごとです。EXEを再生成しても既存の配布プロファイルを自動削除・移行しません。

## 2026-10-11 — 全PCでCPU描画する配布仕様

以下は2026-10-11時点の仕様記録です。2026-10-16の現行electron/main.cjsには`use-gl=angle`、`use-angle=swiftshader`の指定がありません。現在のportableで物理GPU不使用・全PCでのCPU描画を確認したという意味ではありません。最新の再現手順は冒頭のACL修復ランチャー付き手順を優先します。

Windows Electron版はGPUのないPCでの動作を前提とし、GPUがあるPCも同梱SwiftShaderでCPU描画します。electron/main.cjsがappのready前に `use-gl=angle` と `use-angle=swiftshader` を設定します。Three.jsのWebGL APIは維持し、その実行先をCPUのSwANGLE（ANGLE + SwiftShader）へ固定します。GPU優先指定の削除だけでは描画先は固定されないため、起動設定で明示します。

Chromiumの公式指定に従ったOpenGL ESドライバー方式です。ゲーム描画のためにWebGLを無効化するスイッチは使いません。ElectronのGPU processという名称の補助プロセスは存在し得ますが、この描画ドライバーは物理GPUを使いません。ブラウザー版はブラウザー自身の描画設定に従います。Windowsのportable起動時だけは、ACL修復ランチャーがRenderer起動のために`--no-sandbox --disable-gpu`を付けます。これはportableの起動回避策であり、WebGL描画を無効化する設定ではありません。

パッケージにはElectron標準の `vk_swiftshader.dll`、`vk_swiftshader_icd.json`、`vulkan-1.dll` を含めます。ファイルを削除しないでください。portableへの反映は本書冒頭の指定コマンドで再パッケージ化します。

配布済みコードの検査は `node scripts/check_electron_cpu.mjs` です。既定の対象は指定出力先のwin-unpacked/Aerial-Assault.exeで、別のexeを検査するときは第1引数に絶対パスを渡します。検査用の実行時だけremote debuggingを有効にし、描画方式のスイッチは検査から追加しません。exe自身がSwiftShaderを選択したこと、全市街地データのJSON/GLB読込・描画・飛行・ロケット発射・一時停止を確認し、artifacts/electron-cpuへ結果と画像を保存します。物理GPUのない実機での性能や全攻略を保証する検査ではありません。

現行ランチャーはremote-debugging引数を転送しないため、この検査スクリプトを現在の既定パスへ実行しても正常に接続できません。現行portableの合格判定には使用せず、上記の実画面確認を行ってください。coreへ対象を変えるだけでも起動フラグ・描画設定が同じになるとは限りません。

参照: [ChromiumのSwiftShader指定](https://chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md)、[SwiftShaderのCPU描画実装](https://swiftshader.googlesource.com/SwiftShader/+/master/README.md)。

## 過去の文書照合（2026-10-11）

ビルド・配布設定、JSONの生成と写真復元処理をソースへ照合しました。事前検査3件は今回も成功し、Electronバイナリの不在も確認しました。上記のビルド・ブラウザーの成功記録は以前の変更時の結果です。今回の文書更新ではdistの再生成、写真の再生成、EXEの作成・起動は行っていません。

## 前回の文書照合（2026-10-12）

scripts/build.mjs、package.json、electron/main.cjsと資産の存在を再照合しました。台場GLBはコピー対象、台場ルートは未保存、Electron実行バイナリは不在です。都市別読込・保存などSPEC.md記載の既存検査9件は成功しました。今回はMD更新のみでdist・EXEを生成せず、ブラウザー・Electronも起動していません。本書冒頭の指定出力先・コマンドを維持します。

## 現行の敵モデルと確認コマンド（2026-10-13）

Boss D/E/Fのゲーム用モデルはsrcから参照するmake_walking_weapon_glb / make_quadrotor_glb / make_flying_weapon_glbの生成JSをRollupへまとめます。モデルビューアーのHTMLと出力GLBをdistへ別コピーする処理はありません。非同期の地図取得と、生成済みモデルコードの読込を区別してください。既存の副作用importの依存コードも同じバンドルへ含まれます。

今回のMD更新ではNode検査14件が成功しましたが、ビルド・ブラウザーテスト・Electron・EXE生成を行っていません。ブラウザーテストを省く場合、npm run check:boss-d / check:boss-e / check:boss-fは使わず、scripts/check_boss_d.mjs / check_boss_e.mjs / check_boss_e_drones.mjs / check_boss_f.mjsを個別に実行してください。一括コマンドはブラウザー検査も起動します。check:enemy-burstsはNode検査、check:enemy-bursts-browserはブラウザー検査です。

都市別ルート・コピー対象・指定EXE出力先は冒頭の現行手順を維持します。daiba_route.jsonとElectron実行バイナリは現在も不在です。

2巡目もNode検査14件が成功しました。src・route・scripts・electronと配布設定は文書更新前から変更していません。ブラウザーを含むnpm一括コマンドは実行せず、指定EXE出力先も変更していません。

## 2026-10-14 — 最新実装の配布入力

stageDataは直下の都市別JSON、artifacts/routes-gpuの固定名JSON、route-files.jsonに列挙された日時付きJSONを読み込み、同じ都市へルートを追加します。GPU固定名のIDはgpu:接頭辞、日時付きのIDはファイル名と配列位置で区別します。GPU固定名は「GPU生成」、日時付きは日本時間の保存日時を名前へ付けます。追加ファイルだけに有効な都市も選択可能です。渋谷の旧route.jsonへのフォールバックは直下の都市別ファイルが404の場合だけです。

scripts/build.mjsはartifacts/routes-gpuの固定名3ファイルを存在時にコピーし、直下とartifacts/routes-gpuにある都市別の14桁日時付きJSONを列挙して同じ相対位置へコピーします。dist/route-files.jsonも毎回生成します。ルートの新規保存・追加を配布版へ反映するには再ビルドが必要です。

前項までの記録にある「未保存」「ビルド未実行」「EXE未生成」は各記録の日付時点の状態です。現行のEXE作成は本書冒頭の指定コマンド・指定出力先に従い、今回の文書照合ではportable EXEを再生成しません。

## 2026-10-16 — 最新実装のビルド照合

`package.json`、`scripts/build.mjs`、`electron/main.cjs`、ACL修復ランチャー、`src/main.js`の現行Patch構成を再照合しました。存在する全Patchソース（無効化中を含む）と `src/main.js` の `node --check`、`npm run build` は成功しました。生成された `dist/index.html`、Rollupバンドル、都市別データ、追加GLB資産を確認しています。Electron起動、portable EXEの再パッケージ化、実機プレイは今回実施していません。

## 2026-10-16 — 再確認

前回照合後のビルド設定・ACL修復ランチャー・配布入力に変更はありませんでした。全Patchソースと `src/main.js` の再構文検査、`npm run build` は成功し、`dist`を再生成しました。Electron起動とportable EXEの再パッケージ化は未実施です。
