# Batch ID

Web application for batch processing ID and passport photographs: upload, automatic face alignment, manual crop correction, and temporary private storage.

**Status: Stage 5 of 7.** Accounts, plans, quotas, uploads, automatic crops, the crop editor and final photos work. Photos are downloaded one by one, there is no batch history, and expired batches are not deleted yet.

## Quick start

Requires Node.js 24.15+, Python 3.13, PostgreSQL 17 or 18, and a free Supabase project for sign-in. Set up the databases and Supabase as described in [docs/DEVELOPMENT_GUIDE.md](docs/DEVELOPMENT_GUIDE.md), then:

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
| [Development guide](docs/DEVELOPMENT_GUIDE.md) | Setup, commands, conventions |
| [API](docs/API_DOCUMENTATION.md) | Response format and endpoints |
| [Database design](docs/DATABASE_DESIGN.md) | Migration rules, tables and functions |
| [Testing](docs/TESTING.md) | Test suites and how to run them |
| [Security](docs/SECURITY.md) | Controls in place and planned |
| [Storage and retention](docs/STORAGE_AND_RETENTION.md) | File lifecycle and cleanup |
| [Dependency licences](docs/DEPENDENCY_LICENSES.md) | Every direct dependency |
| [Dataset licences](docs/DATASET_LICENSES.md) | Test dataset records |
