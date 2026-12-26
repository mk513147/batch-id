import { config } from 'zod';

// Otherwise Zod tries to generate code, which the Content-Security-Policy blocks and reports.
config({ jitless: true });
