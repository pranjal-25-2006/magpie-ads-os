import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Against a shared database the files would empty each other's tables, so run them one at a time there.
  test: { fileParallelism: !process.env.TEST_DATABASE_URL },
})
