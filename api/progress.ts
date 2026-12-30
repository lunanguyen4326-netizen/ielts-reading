import progress from '../server/progress.ts';

export default {
  fetch(request: Request): Promise<Response> {
    return progress(request);
  }
};
