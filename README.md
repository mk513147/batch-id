# Batch ID

Web application for batch processing ID and passport photographs: upload, automatic face alignment, manual crop correction, and temporary private storage.

**Status: all 7 stages of Version 1 are built. Nothing is deployed.** What is left before launch is in [Architecture](docs/ARCHITECTURE.md#before-launch).

## Quick start

**New to this?** Follow the [step-by-step setup guide](docs/DEVELOPMENT_GUIDE.md). It assumes no technical knowledge.

Requires Node.js 24.15+, Python 3.13, PostgreSQL 17 or 18, and a free Supabase project for sign-in. With the [databases](docs/DEVELOPMENT_GUIDE.md#part-3-create-the-databases) and [Supabase](docs/DEVELOPMENT_GUIDE.md#part-4-set-up-sign-in-with-supabase) ready:

```
npm install
npm run worker:setup
copy .env.example .env      # then fill in the values
npm run db:migrate
npm run dev:api             # terminal 1
npm run dev:web             # terminal 2, http://localhost:5173
npm run worker:run          # terminal 3, opens ZIP files, crops photos, cleans up
```

## Documentation

| Document | Contents |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | Components, hosting, decisions |
| [Development guide](docs/DEVELOPMENT_GUIDE.md) | Step-by-step setup, troubleshooting, commands, conventions |
| [API](docs/API_DOCUMENTATION.md) | Response format and endpoints |
| [Database design](docs/DATABASE_DESIGN.md) | Migration rules, tables and functions |
| [Testing](docs/TESTING.md) | Test suites and how to run them |
| [Security](docs/SECURITY.md) | Controls in place and planned |
| [Storage and retention](docs/STORAGE_AND_RETENTION.md) | File lifecycle and cleanup |
| [Dependency licences](docs/DEPENDENCY_LICENSES.md) | Every direct dependency |
| [Dataset licences](docs/DATASET_LICENSES.md) | Test dataset records |
