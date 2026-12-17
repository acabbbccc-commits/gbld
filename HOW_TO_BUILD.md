# EXE・Android APKのビルド

更新日: 2026-10-18

プロジェクトルートで実行します。Windows版はElectronのportable EXE、Android版はCapacitor 8.5.3のdebug APKです。

## コマンド一覧

| 作成するもの | コマンド | 出力 |
| --- | --- | --- |
| Web資産だけ | `npm run build` | `dist/` |
| EXEだけ | `npm run dist:win` | `release-exe\Aerial-Assault-1.0.0-portable.exe` |
| APKだけ | `npm run dist:apk` | `release-apk/Aerial-Assault-1.0.0-debug.apk` |
| EXEとAPKを同時に | `npm run dist:all` | 上記2か所 |
| Androidプロジェクトの生成・同期だけ | `npm run android:sync` | `android/` |
| Android Studioで開く | `npm run android:open` | 同期済みの`android/`を開く |

出力名のバージョンは`package.json`の`version`に従います。
`npm run build`だけではEXE・APKは作成しません。

## 初回準備

### English source audit (Python 3 required)

Every Web build runs `scripts/check_english_sources.py` before touching `dist/`.
This includes builds invoked by EXE/APK packaging and Android synchronization.
Japanese text outside `src/locales/*.json` or unreadable/invalid source data stops the build with a nonzero exit code.
Install Python 3 on PATH, or set `PYTHON` to the Python executable's full path.

- Run manually: `python scripts/check_english_sources.py` or `npm run check:english-sources`.
- Run scanner tests: `python scripts/test_english_sources.py`.
- Findings include the file, line and column. The same rule applies to escaped Japanese in JSON.
- The audit covers source, comments, inline HTML scripts and authored JSON.
  Dependencies, build outputs, backups, reports, documentation and imported GIS JSON are excluded.

Node.js 22以上とnpmが必要です。ロックファイルに固定した依存関係を導入します。

```powershell
Set-Location -LiteralPath 'C:\Users\USERNAME\gbld'
npm ci
if ($LASTEXITCODE -ne 0) { throw '依存関係の導入に失敗しました' }
```

EXE作成にはWindowsと.NET Framework 4.xのC#コンパイラーが必要です。
`dist:win`と`dist:all`は`tools/portable/PortableAclLauncher.cs`を毎回コンパイルし、既存の`afterPack`フックで組み込みます。
ACL修復ランチャーの詳細・手動作成手順は[HOW_TO_BUILD_EXE.md](HOW_TO_BUILD_EXE.md)を参照してください。
EXE出力先は既存の指定先を維持します。失敗しても別の出力先へ自動変更しません。

APK作成には次の環境が必要です。

- Android Studio 2025.2.1以上
- JDK 21推奨（同梱Gradle 8.14.3で利用可能なJava 21〜24）
- Android SDK Platform 36、Build-Tools 36.0.0、Platform-Tools（SDK Managerで導入）
- 初回のGradle・Android依存関係のダウンロード用ネット接続

Android版の最小OSはAndroid 7.0（API 24）です。
Android StudioのJDKと、PowerShellの`JAVA_HOME`が指すJDKは異なることがあります。
次の環境変数を、実際にインストールしたパスへ設定します。

```powershell
# このPCではユーザー環境変数にJDK 21を設定済み。起動済みのPowerShellへ反映する場合:
$env:JAVA_HOME = [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& "$env:JAVA_HOME\bin\java.exe" -version
```

上の代入は現在のPowerShellへ反映するためのものです。このPCではMicrosoft OpenJDK 21.0.12.1を`C:\Users\USERNAME\.jdks\jdk-21.0.12.1+1`へ導入し、ユーザー環境変数`JAVA_HOME`を永続設定しています。新しい環境を引き継ぐには、起動済みのターミナルやCodexを再起動するか、上のコマンドで反映してください。
別PCではインストールしたJDK 21のパスを指定します。`JAVA_HOME`が未設定の場合はWindowsの標準パスにあるAndroid Studioの`jbr`を探します。
Java 17や25の設定は、APK作成コマンドがWebビルド開始前にエラーにします。
Android Studioの`jbr`がJava 21〜24なら、そのパスを`JAVA_HOME`に指定できます。
SDKは`ANDROID_HOME`、`ANDROID_SDK_ROOT`、Windowsの`%LOCALAPPDATA%\Android\Sdk`の順で探します。
WindowsではGradleのローカル通信用一時パスにプロジェクト内の`.tmp-java/`を使います。長いTEMPパスによる`Unable to establish loopback connection`を避ける設定で、ビルド子プロセスだけに適用します。

## 個別にビルドする

```powershell
# EXEだけ（Android環境は不要）
npm run dist:win
```

```powershell
# APKだけ（ElectronやC#コンパイラーは使わない）
npm run dist:apk
```

APKコマンドはWebビルド → Capacitor用Web資産の準備 → Android生成（初回のみ）→ `cap sync android` → `gradlew assembleDebug` → `release-apk/`へのコピーを実行します。
Gradleの元の出力は`android/app/build/outputs/apk/debug/app-debug.apk`です。
成功したAPKだけを`release-apk/`へコピーします。失敗時には前回のAPKが残ることがあるため、終了コードと更新日時を確認してください。

## 両方を同時にビルドする

```powershell
npm run dist:all
if ($LASTEXITCODE -ne 0) { throw 'EXEまたはAPKの作成に失敗しました。ログを確認してください' }
```

両環境の事前確認後、ランチャーをコンパイルし、Web資産を一度だけビルドします。
Android同期が完了したら、ElectronのEXE作成とGradleのAPK作成を並列に実行します。
一方が失敗しても、開始済みのもう一方が終了するまで待ち、全体は失敗として終了します。成功した側の成果物は残ります。
`dist:win`と`dist:apk`を別のターミナルで同時起動すると`dist/`の再生成が競合するため、同時作成には`dist:all`を使ってください。

## Android Studioで確認する

```powershell
npm run android:sync
if ($LASTEXITCODE -ne 0) { throw 'Android同期に失敗しました' }
npm run android:open
```

同期だけならJDK・SDKの事前検査は行いません。Gradle実行前にAndroid Studio側でJDK 21とSDKを設定してください。
実機またはエミュレーターで起動し、SHIBUYA/SHINJUKUの地図、ルート、タッチ操作、音、保存、画面回転、復帰後の動作を確認してください。
USBデバッグを有効にした端末へCLIから入れる場合:

```powershell
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r '.\release-apk\Aerial-Assault-1.0.0-debug.apk'
```

## 配布用署名と管理対象

通常コマンドのAPKはAndroidのdebug鍵で自動署名される動作確認用です。
ストア提出・正式配布用はAndroid Studioの **Build → Generate Signed App Bundle / APK** で専用のkeystoreを指定し、APKまたはAABを作成してください。
keystoreやパスワードはリポジトリへ保存しないでください。APK名のバージョン変更とは別に、正式更新時は`android/app/build.gradle`の`versionCode`を増やし、`versionName`も更新します。

`capacitor.config.json`でアプリIDと`webDir: build-capacitor`を設定しています。
`scripts/dist.mjs`が`dist/`を`build-capacitor/`へコピーし、`file://`専用の巨大な`offline-assets.js`を除外します。
AndroidではCapacitorのローカル配信で同梱GLB・JSONを読みます。開発サーバーのURLは設定していません。
`android/`のネイティブソースとGradle Wrapperは管理対象です。Webコピー、Gradleキャッシュ、`local.properties`、成果物はGit対象外です。
ゲームのタッチ操作・性能・実機での互換性はパッケージ作成と別に検証が必要です。

公式資料: [Capacitorの環境要件](https://capacitorjs.com/docs/getting-started/environment-setup)、[導入・同期](https://capacitorjs.com/docs/getting-started)、[GradleのJava互換性](https://docs.gradle.org/8.14.3/userguide/compatibility.html)。

## 今回の確認結果（2026-10-18）

`node --check scripts/dist.mjs`、`npm run android:sync`が成功しました。
Webビルド、Androidプロジェクトの新規生成、Capacitor同期、都市GLB・ルートJSON・ゲームJSの配置、`offline-assets.js`の除外、依存バージョンとロックファイルの一致を確認しています。
`npm run dist:apk`は現在の`JAVA_HOME`がJava 17のため、事前検査で想定どおり停止しました。
このPCのAndroid Studio同梱JDKはJava 25です。その後、Microsoft OpenJDK 21.0.12.1を導入し、ユーザーの`JAVA_HOME`を切り替えました。
JDK切り替え後、Windowsの長い一時パスによるローカル通信エラーを修正し、`npm run dist:apk`が成功しました。
`release-apk/Aerial-Assault-1.0.0-debug.apk`への出力まで確認済みです。EXEの最終パッケージ生成、並列パッケージ実行、Android実機起動は今回未検証です。
