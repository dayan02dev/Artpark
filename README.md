# ARTPARK

Monorepo for ARTPARK's web portals. Each app keeps its original layout under `apps/`.

| Path | App |
|---|---|
| `apps/website` | artpark.in website and CMS |
| `apps/apply` | Applications platform: frontend, FastAPI backend, AWS SAM infra |
| `apps/hr` | Careers and hiring: talent-engine, hiring-engine, API server |

Build, test and deploy instructions live in each app's own README.

Secrets never go in this repository. Use each app's `.env.example` as the template.
