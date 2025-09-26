# Mitsucari Study Timetable

社内勉強会用のタイムテーブルを管理するフロントエンドです。Supabase でセッション情報と認証を管理し、Vercel でホスティングすることを想定しています。許可されたメンバーだけがブラウザから内容を編集し、それ以外の閲覧者にはタイムテーブルのみを公開できます。

## スタック
- Vite + React + TypeScript
- Tailwind CSS
- Supabase (Auth + Postgres + Realtime)
- Vercel (ホスティング)

## プロジェクト構成
```
.
├─ src/
│  ├─ App.tsx                // タイムテーブル UI & 編集ロジック
│  ├─ lib/supabaseClient.ts  // Supabase クライアント初期化
│  ├─ types.ts               // 共有型定義
│  └─ index.css              // Tailwind エントリ
├─ supabase/schema.sql       // DB と RLS ポリシー定義
├─ .env.example              // 必要な環境変数テンプレート
└─ README.md
```

## 事前準備
1. Node.js 20.19 以上 (または 22.12 以上) と npm 10 系
2. Supabase プロジェクト
3. Vercel アカウント

> **注意**: リポジトリ作成直後のローカル Node.js 20.9 では Vite が警告します。必要に応じてバージョンを上げてください。

## ローカル開発
```bash
npm install
cp .env.example .env.local
# .env.local を編集して Supabase 情報と編集者メールアドレスを設定
npm run dev
```

`npm run build` で本番ビルド、`npm run preview` でビルド結果を確認できます。

## Supabase セットアップ
1. Supabase SQL Editor で `supabase/schema.sql` を実行します。
   - `sessions` テーブル (タイムテーブル本体)
   - `editor_emails` テーブル (編集権限リスト)
   - RLS の設定 (全員閲覧可、編集は編集権限者のみ)
2. `editor_emails` に編集を許可したいメールを INSERT します。
   ```sql
   insert into public.editor_emails (email, label)
   values ('suzuki@example.com', '運営チーム');
   ```
3. Supabase Auth 設定
   - 「Email」>「Email OTP」を有効にするとワンタイムパスワードでログインできます。
   - ログイン後のリダイレクト URL にローカル (`http://localhost:5173`) と本番 (Vercel ドメイン) を登録してください。

## 環境変数
`.env.local` (Vite) と Vercel の Environment Variables に同じ値を設定します。

| Name | 説明 |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase プロジェクト URL |
| `VITE_SUPABASE_ANON_KEY` | anon public key |
| `VITE_SUPABASE_REDIRECT_URL` | Supabase のメールリンクが戻ってくる URL。ローカル時は `http://localhost:5173` |
| `VITE_ALLOWED_EDITOR_EMAILS` | 編集許可するメールアドレスをカンマ区切りで列挙 (例: `suzuki@example.com,tanaka@example.com`) |
| `VITE_EVENT_START` | タイムテーブルのデフォルト開始時刻 (ISO 8601) |
| `VITE_EVENT_SESSION_COUNT` | デフォルトの枠数 (数字) |
| `VITE_EVENT_SESSION_DURATION` | 1 枠の時間 (分) |

> フロント側では `VITE_ALLOWED_EDITOR_EMAILS` で編集 UI を制御しますが、必ず Supabase 側で RLS ポリシーも設定し、バックエンドでも制限してください。

## 使い方
- 未ログインでもタイムテーブルを閲覧可能。
- 許可済みメールでログインすると、各セッションの編集フォームと枠の追加フォームが利用できます。
- Supabase Realtime を購読しているため、他の人が更新すると自動で反映されます。
- セッションが 0 件の場合は「デフォルト 5 枠を投入」ボタンで開始時刻から 40 分刻みの枠をまとめて追加できます。

## Vercel へのデプロイ手順
1. GitHub などに本リポジトリをプッシュ。
2. Vercel で「New Project」→ リポジトリを選択。
3. Build Command は `npm run build`、Output Directory は `dist`。
4. 環境変数 (`Settings > Environment Variables`) に `.env.local` と同じ値を登録。
5. Deploy 後、Supabase Auth のリダイレクト URL に Vercel の本番ドメインを追加。
6. 動作確認し、必要に応じてカスタムドメインを設定。

## 今後の発展案
- セッション資料 URL やタグの追加
- 参加申込/フィードバックフォームとの連携
- 運営メモや Slack 通知との連動

Happy hacking!
