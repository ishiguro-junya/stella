# リリース手順

GitHub Actionsの`release.yaml`を`main`から手動実行し、GitHub Release、自動更新用ファイル、Homebrew Caskを公開します。  
Apple Silicon向けに配布します。  
macOSアプリはアドホック署名で配布します。  
アドホック署名はアプリの改変検知に利用できますが、配布元の本人性、Appleによる検査、公証は保証しません。  
自動更新用ファイルにはTauri Updaterの署名を付けます。  
秘密鍵、検査、例外、公開前の安全性方針は[セキュリティ](../specifications/security.md)に従います。  

## 事前設定

GitHubの`release` Environmentに必須レビュー担当者を設定します。  
同じEnvironmentへ、次の秘密情報を保存します。  

- `STELLA_UPDATER_PRIVATE_KEY`: 自動更新用の秘密鍵
- `STELLA_UPDATER_PRIVATE_KEY_PASSWORD`: 自動更新用の秘密鍵のパスワード
- `STELLA_RELEASE_TOKEN`: `ishiguro-junya/stella`だけにContentsの読み書きを許可したFine-grained personal access token

`STELLA_RELEASE_TOKEN`でCask更新コミットをプッシュするため、通常のCIとHomebrew Cask検証が起動します。  
標準の`GITHUB_TOKEN`でプッシュしたコミットは、後続のワークフローを起動しません。  
`updater-prerelease`と`updater-stable`がない場合は、保護された公開ジョブが公開前にプレリリースとして作成します。  
どちらも配布一覧上はプレリリースとして扱い、`latest.json`だけを更新します。  

## 公開する

Actionsの「Release」を開き、`main`を選んで、先頭の`v`を含まないSemVerを入力して実行します。  
変更を提出する前のローカル検査は[テスト](testing.md)に従います。  
その後、`release` Environmentの承認を待ってから公開を開始します。  
バージョン形式、`main`、タグとGitHub Releaseの重複、対象SHAと`origin/main`の不一致、または作業ツリーの変更がある場合は公開前に失敗します。  

ワークフローは署名付きアプリ、ZIP、Updater archive、署名、同梱Git archiveを作成し、アプリのバージョン、Bundle ID、arm64、同梱ツール、アドホック署名を検査します。  
前回の`v*`タグ以降のコミット件名からリリースノートを作成し、Cask更新コミットは含めません。  
4つの成果物を含む下書きReleaseを確認して公開し、プレリリースでは`updater-prerelease`だけ、安定版では両方の更新フィードを置き換えます。  
公開直後に、GitHub Releaseの公開状態、プレリリース状態、4成果物の名前とSHA-256、更新フィードの`latest.json`がローカル成果物と一致することを確認します。  
最後にCaskを更新して`main`へプッシュし、Homebrew Cask検証の成功まで待ちます。  

## 検査の公開例外

公開例外にできるのは、現在の証拠と残る危険を利用者へ提示した後、検査名を明示して承認された非セキュリティ検査だけです。  
セキュリティ検査、機密情報検出、期限切れの例外、通信失敗、署名検証、成果物検証の失敗は例外にできません。  
例外を使う場合もレビューの`BLOCKED`を`PASS`へ読み替えず、例外対象、成功済み検査、残る危険、利用者の明示承認を公開判断として記録します。  
最終報告では例外にした検査と通常どおり成功した検査を分けます。  

## 失敗した場合

タグ、GitHub Release、更新フィード、Caskの公開後に失敗した場合、ワークフローは自動削除や自動上書きを行いません。  
Actionsログと対象Releaseを確認し、未完了の更新フィードまたはCask更新だけを手動で完了させます。  
同じバージョンを再実行しないため、タグまたはGitHub Release作成前に失敗した場合だけ、原因を直して同じバージョンで再実行します。  
