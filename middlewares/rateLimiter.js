// middlewares/rateLimiter.js
const rateLimit = require('express-rate-limit');

/**
 * Limita a 20 intentos cada 15 minutos por IP en rutas de autenticación.
 * Cambia max / windowMs según tus necesidades.
 */
module.exports = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 20, // 20 intentos por IP (login, registro, recuperar contraseña)
  message: {
    status: 'fail',
    message: 'Demasiados intentos, inténtalo de nuevo en 15 minutos.'
  },
  standardHeaders: true,    // RateLimit-* headers
  legacyHeaders: false
});
