/**
 * Backwards-compatible entry point for the BKT demo seeder.
 *
 * Keep data writes in seed-bkt-data.js, which uses the generated Prisma client
 * and therefore stays aligned with prisma/schema.prisma. This file used to
 * duplicate the writes with raw SQL, bypassing Prisma's current schema types.
 */
require('./seed-bkt-data.js');
