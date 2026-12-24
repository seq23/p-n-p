import { handleAgree } from '../_lib/agreement-route.mjs';

export const onRequest = (context) => handleAgree(context);
