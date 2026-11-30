const express      = require('express');
const authController = require('@controllers/authController');
const requireUser  = require('@middlewares/requireUser');
const rateLimiter  = require('@middlewares/rateLimiter');   // ⬅️ nuevo (100 req/15 min)

const router = express.Router();

/* --- Auth --- */
router.post('/signup', rateLimiter, authController.signup); 
router.post('/login',  rateLimiter, authController.login);
router.post('/logout', authController.logout);
router.post('/password/forgot', rateLimiter, authController.forgotPassword);
router.post('/password/reset', rateLimiter, authController.resetPassword);

module.exports = router;
