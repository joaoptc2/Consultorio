import { generateVAPIDKeys } from 'web-push';

/** Prints a new VAPID key pair for Web Push (`pnpm vapid:generate`). */
const keys = generateVAPIDKeys();
console.log('# Adicione ao .env (gere uma única vez — trocar as chaves invalida as inscrições existentes):');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('VAPID_SUBJECT=mailto:contato@seudominio.com.br');
