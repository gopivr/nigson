import base from './vitest.distributor.config.mjs';

export default {
  ...base,
  test: {
    ...base.test,
    include: ['projects/shared-ui/src/lib/review.service.spec.ts']
  }
};
