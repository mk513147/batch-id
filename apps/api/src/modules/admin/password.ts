import { randomBytes } from 'node:crypto';

/** 32 characters that are not mistaken for each other when read aloud or copied by hand. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz123456789';

/** A random password of 80 bits, such as k7mq-2xvd-9hpr-t4wn. */
export function generatePassword(): string {
  const characters = Array.from(randomBytes(16), (byte) => ALPHABET[byte % ALPHABET.length]);
  return [0, 4, 8, 12].map((start) => characters.slice(start, start + 4).join('')).join('-');
}
