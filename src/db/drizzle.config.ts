import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const url = process.env['DATABASE_URL'];

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set in environment variables.`);
  return value;
};

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: url
    ? { url }
    : {
        host: required('SQL_HOST'),
        user: required('SQL_ADMIN_USER'),
        password: required('SQL_ADMIN_PASSWORD'),
        database: required('SQL_DB_NAME'),
        ssl: false,
      },
  verbose: true,
});
