# pptb-web

The official website for Power Platform ToolBox - showcasing features and providing easy downloads for the desktop application.

## Overview

This is a Next.js-based static website built with TypeScript and Tailwind CSS that:

- Showcases the key features of Power Platform ToolBox
- Automatically detects the user's operating system (Windows, macOS, or Linux)
- Provides smart download links from the latest GitHub release of the [desktop-app](https://github.com/PowerPlatformToolBox/desktop-app)
- Features a responsive, modern design

## Tech Stack

- **Next.js 16** - React framework with App Router
- **TypeScript** - Type-safe development
- **Tailwind CSS 4** - Utility-first CSS framework
- **Supabase** - Backend service (ready for future enhancements)

## Getting Started

### Prerequisites

- Node.js 20 or higher
- npm or yarn

### Installation

```bash
# Clone the repository
git clone https://github.com/PowerPlatformToolBox/pptb-web.git
cd pptb-web

# Install dependencies
npm install

# Run the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the website.

Before deploying intake resubmission, apply `scripts/resubmit-tool-intake.sql` in the Supabase SQL editor. It installs the service-role-only function that atomically refreshes a `needs_changes` intake and its category/contributor relationships.

### Intake icon previews

The intake form previews the SVG declared by `package.json`'s `icon` field, relative to the package's `dist/` folder (for example, `icons/tool.svg` resolves to `dist/icons/tool.svg`; an explicit `dist/` prefix is also supported, matching desktop). Light and dark previews reproduce the desktop app's compact tool card: a 20px SVG in a 30px icon container, beside the package display name and version. All SVGs retain their authored colors; unlike desktop's monochrome fallback, the preview never uses theme-color masks or recolors an icon. The cards use desktop theme colors independently of the site's theme and stack on narrow screens. After submission and during admin review, previews use the submitted npm version rather than `latest`. Reviewers can describe visibility/contrast issues in the existing review notes and request changes.

The authenticated `/api/package-icon` endpoint reads regular files from the npm tarball without extracting files to disk. Previews support npm-registry-hosted tarballs up to 25 MB (100 MB expanded) and SVGs up to 256 KB. Missing, oversized, unavailable or unrenderable icons show an explicit error; they do not change existing intake validation rules. SVGs are rendered as isolated images, not injected into the page.

Before deploying the combined Ideas board, follow the [Ideas rollout guide](docs/IDEAS_BOARD_ROLLOUT.md). Apply its database migration first; it preserves the legacy desktop RPC contracts and adds maintainer status management and GitHub issue linking.

### Anonymous tool idea search

The marketplace links to `/tools/check-idea`, where anyone can compare a description with active tools without signing in. The search sends the description to Microsoft Foundry and does not save it in the website database. It compares up to five nearest candidates and displays those with a model-estimated task similarity of at least 90%, allowing for differences in scope and features; this is not a guarantee of duplication or uniqueness. An incomplete similarity index or model failure is reported rather than shown as a successful empty search. The anonymous search allows up to 40 seconds per parallel model comparison.

Deploy the `idea_search_quota` migration from the Supabase repository before enabling this feature. The service-role-only quota permits 100 searches across all users per one-hour window and fails closed if unavailable. This shared cap bounds model costs but can be exhausted by any user; use deployment-level bot protection for additional abuse mitigation. Configure the existing Supabase service role and Foundry similarity variables in `.env.example`, and keep the published-tool similarity index current using the existing administrator indexing endpoint.

### Running a Fork Without Supabase

If you are testing from a fork and do not have Supabase credentials, you can still run the app locally:

- Leave `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` unset.
- Public tool endpoints automatically return built-in mock data.
- Protected pages now enter a local mock-auth mode automatically, so pages like `/dashboard`, `/submit-tool`, and `/rate-tool` can be exercised without Supabase credentials.

### User profiles

Signed-in users can open `/profile` from the circular avatar menu on desktop or mobile to edit
their public display name, optional LinkedIn profile URL, and Discord handle.
The avatar menu includes Profile, Dashboard, and Sign out. It uses the account's
avatar when available and a user icon when the avatar is missing or cannot load.
A persistent reminder appears in the header when the display name is missing or
email-like. Completion is optional: reviews remain allowed and anonymous until
a valid name is saved. Saving a name also updates the attribution of existing
reviews. The reminder refreshes immediately after a successful save.

Before deploying profile editing, run
[profile-name-sync.sql](docs/sql/profile-name-sync.sql) in the Supabase SQL editor.
If you ran an earlier version, run this updated version too. Profile names now
take precedence over provider metadata, so later auth updates cannot overwrite
a user's chosen name. The script preserves the current trigger bindings and
does not invent names or backfill missing ones. Deliberately changing or clearing
auth name metadata no longer replaces a nonblank profile name; use `/profile`.

`GET /api/profile` and `PATCH /api/profile` require a verified user token. They
read/write only the caller's editable fields, never accept a target user ID, and
return uncached responses. Names are required when saving the form (1-100
characters, no email address); contact fields can be cleared. Email, avatar, and
developer status cannot be edited here. This feature requires Supabase and has no
mock-success save path. Keep the profile privacy RLS restrictions in place; this
feature does not grant public access to profiles.

## Available Scripts

- `npm run dev` - Start the development server
- `npm run build` - Build for production
- `npm run start` - Start the production server
- `npm run lint` - Run ESLint

## Deployment

This website is designed to be deployed as a static site. It works with:

- **Vercel** (recommended) - Zero configuration deployment
- **Netlify** - Static site hosting
- **GitHub Pages** - Free hosting for public repositories
- **Any static hosting service**

### Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/PowerPlatformToolBox/pptb-web)

Or using the Vercel CLI:

```bash
npm install -g vercel
vercel
```

### Discord Notifications

Tool submission, update and verification events can be posted to the PPTB Agent Discord bot. Set both variables in the deployment environment (for example, Vercel → Project Settings → Environment Variables):

| Variable                | Description                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `DISCORD_EVENTS_URL`    | The bot's signed event endpoint.                                                   |
| `DISCORD_EVENTS_SECRET` | Shared secret for request signing. It must match the secret configured on the bot. |

If either variable is missing, notifications are skipped. Each request is a JSON body `{ type, id, occurredAt, data }` with the headers `X-PPTB-Timestamp` (Unix seconds) and `X-PPTB-Signature` (`sha256=` + hex HMAC-SHA256 of `${timestamp}.${body}`). Notifications are sent after the response with Next.js `after()`, use a 5 second timeout, and never affect the API response. Failures are logged with `console.error`. `NEXT_PUBLIC_SITE_URL` is used to build tool and admin review links.

## Features

### OS Detection

The website automatically detects the user's operating system and displays the appropriate download button for their platform.

### GitHub Release Integration

Downloads are automatically fetched from the latest release of the desktop-app repository, ensuring users always get the most recent version.

### Responsive Design

The website is fully responsive and works seamlessly on desktop, tablet, and mobile devices.

### Features Showcase

Six key features are highlighted with icons and descriptions:

1. Solution Management
2. Environment Tools
3. Code Generation
4. Plugin Management
5. Data Import/Export
6. Performance Monitoring

## Project Structure

```
pptb-web/
├── app/
│   ├── about/              # XrmToolBox tribute page
│   ├── auth/
│   │   └── signin/         # OAuth sign-in page (Microsoft, Google, GitHub)
│   ├── dashboard/          # Authenticated user dashboard
│   ├── rate-tool/          # Tool rating page
│   ├── tools/
│   │   ├── [id]/           # Individual tool details page
│   │   └── page.tsx        # Tools showcase page
│   ├── layout.tsx          # Root layout with metadata
│   ├── page.tsx            # Homepage
│   └── globals.css         # Global styles
├── components/
│   ├── animations/         # Reusable animation components
│   ├── Button.tsx          # Button component
│   ├── Container.tsx       # Container component
│   ├── DownloadButton.tsx  # Smart download button with OS detection
│   ├── Footer.tsx          # Footer component
│   ├── Header.tsx          # Header with navigation
│   └── ...                 # Other components
├── lib/
│   ├── os-detection.ts     # OS detection utility
│   ├── github-api.ts       # GitHub API integration
│   └── supabase.ts         # Supabase client and types
├── styles/
│   └── globals.css         # Custom theme and styles
└── public/                 # Static assets
```

## Pages

### Public Pages

- **Home (`/`)**: Main landing page with features and download button
- **Tools (`/tools`)**: Showcase of all available tools with filtering by category
- **About (`/about`)**: Tribute to XrmToolBox and Tanguy (with placeholder text)
- **Tool Details (`/tools/[id]`)**: Individual tool page with features, ratings, and version info

### Authentication

- **Sign In (`/auth/signin`)**: OAuth authentication with Microsoft, Google, and GitHub

### Protected Pages (Requires Authentication)

- **Dashboard (`/dashboard`)**: User dashboard with tool analytics (downloads, ratings, AUM)
- **Rate Tool (`/rate-tool`)**: Form to rate and review tools

## Features

### Authentication

- OAuth sign-in with three providers: Microsoft (Azure AD), Google, and GitHub
- Protected routes automatically redirect to sign-in
- Graceful handling when Supabase is not configured (uses mock data)

### Tool Management

- Browse all tools with category filtering
- View detailed information about each tool
- Rate and review tools (authenticated users only)
- Real-time statistics: downloads, ratings, and AUM (Active User Months)

### User Dashboard

- Overview of all tools with sortable analytics
- Quick access to rate tools
- Statistics summary (total tools, downloads, average rating)

## Supabase Integration

The website integrates with Supabase for:

- User authentication (OAuth providers)
- Tool data storage and retrieval

### Environment Variables (Updated)

Supabase configuration no longer uses `NEXT_PUBLIC_` prefixed variables. Instead set the following in your `.env.local`:

```bash
SUPABASE_URL=your-project-url.supabase.co
SUPABASE_ANON_KEY=your-anon-key
```

#### GitHub Actions token

Tool updates and intake conversions require a GitHub token in the server environment:

```bash
GH_PAT_TOKEN=your-github-token
```

Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens) for an account with access to `PowerPlatformToolBox/tool-management`. Select that repository and grant **Actions: Read and write** repository permission. The token must be approved by the organization if its policy requires approval. Alternatively, a classic token needs the `repo` scope and any required organization SSO authorization.

Set `GH_PAT_TOKEN` for the environment running the app. For local development, add it to `.env.local` and restart the server. On Vercel, update the variable for the appropriate environment and redeploy. A GitHub `401 Bad credentials` response means the supplied token was rejected; check for an expired, revoked, incorrect, or malformed value and replace it as needed. Do not share or commit the token.

GitHub Sponsors uses a separate `GH_CLASSIC_TOKEN` with permission to view the organization's sponsorships. It is not used to dispatch tool workflows.

Client components now initialize Supabase via a lightweight hook `useSupabase()` that fetches configuration from an internal API route (`/api/supabase-config`). This prevents accidental exposure of additional server-only environment variables while still allowing the (safe) anon key to be used in the browser.

### Usage in Client Components

```tsx
import { useSupabase } from "@/lib/useSupabase";

export function Example() {
    const { supabase } = useSupabase();
    // supabase will be null until initialized
    // Add guards before calling auth/data methods
}
```

### Server-Side Usage

For server components or route handlers, use the server client in `lib/supabase.ts`.

- User ratings and reviews
- Analytics tracking

See [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) for detailed setup instructions.

## Future Enhancements

- Implement real-time analytics updates
- Add blog or news section
- Create video tutorials section
- Add community showcase

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## Links

- [Desktop App Repository](https://github.com/PowerPlatformToolBox/desktop-app)
- [Latest Releases](https://github.com/PowerPlatformToolBox/desktop-app/releases)

---

Made with ❤️ for the Power Platform community
