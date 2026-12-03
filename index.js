/**
 * Featx Launcher - Entrypoint
 * Inicia o servidor de autenticação e o bot Discord no mesmo processo
 */

try { require('dotenv').config() } catch (_) {}

// Sobe o servidor HTTP
require('./server')

// Sobe o bot Discord
require('./bot')
