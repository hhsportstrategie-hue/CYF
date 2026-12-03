'use strict';

const { loadEnvFile } = require('./config');
loadEnvFile();

const express    = require('express');
const cors       = require('cors');
const path       = require('path');
const Database   = require('better-sqlite3');
const fs         = require('fs');

// ── Modèles ──────────────────────────────────────────────────────
const GameModel   = require('./models/game');
const EnigmaModel = require('./models/enigma');
const TeamModel   = require('./models/team');
const ScoreModel  = require('./models/score');

// ── Routes ───────────────────────────────────────────────────────
const gamesRouter   = require('./routes/games');
const enigmasRouter = require('./routes/enigmas');
const teamsRouter   = require('./routes/teams');
const scoresRouter  = require('./routes/scores');
const { createAuth } = require('./auth');

// ── Base de données ───────────────────────────────────────────────
// Ordre de priorité : DB_PATH, puis le disque persistant Railway
// (RAILWAY_VOLUME_MOUNT_PATH, fourni automatiquement), puis server/db/.
// Base séparée en test pour ne jamais toucher aux données de démo.
const IS_TEST    = process.env.NODE_ENV === 'test';
const DEFAULT_DB = IS_TEST ? 'test.sqlite' : 'cyf.sqlite';
const DB_DIR     = (!IS_TEST && process.env.RAILWAY_VOLUME_MOUNT_PATH) || path.join(__dirname, 'db');
const DB_PATH    = process.env.DB_PATH || path.join(DB_DIR, DEFAULT_DB);
const SCHEMA     = path.join(__dirname, 'db', 'schema.sql');
const SEED       = path.join(__dirname, 'db', 'seed.sql');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const isNewDb = !fs.existsSync(DB_PATH);

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialiser le schéma si nécessaire
const schema = fs.readFileSync(SCHEMA, 'utf8');
db.exec(schema);

// Nouvelle base : charger la démo SM Caen (désactivable avec SEED_DEMO=0)
if (isNewDb && !IS_TEST && process.env.SEED_DEMO !== '0') {
  db.exec(fs.readFileSync(SEED, 'utf8'));
  console.log('🌱  Base créée et données de démo SM Caen chargées.');
}

// ── Instances modèles ─────────────────────────────────────────────
const models = {
  Game:   new GameModel(db),
  Enigma: new EnigmaModel(db),
  Team:   new TeamModel(db),
  Score:  new ScoreModel(db),
};

// ── Application Express ───────────────────────────────────────────
const app = express();
// Derrière un proxy (nginx, hébergeur) : TRUST_PROXY=1 pour lire la vraie IP des visiteurs.
// Sur Railway, activé automatiquement (un seul proxy devant l'application).
const TRUST_PROXY = process.env.TRUST_PROXY || (process.env.RAILWAY_ENVIRONMENT ? '1' : '');
if (TRUST_PROXY) app.set('trust proxy', Number(TRUST_PROXY) || TRUST_PROXY);
app.use(cors());
app.use(express.json());

// Servir le frontend statique
app.use(express.static(path.join(__dirname, '..', 'client')));

// ── API Routes ────────────────────────────────────────────────────
// ── Authentification administrateur ───────────────────────────────
const auth = createAuth();
const { requireAdmin } = auth;
app.use('/api/auth', auth.router);

app.use('/api/games',   gamesRouter(models, { requireAdmin }));
app.use('/api/enigmas', enigmasRouter(models, { requireAdmin }));
app.use('/api/teams',   teamsRouter(models, { requireAdmin }));
app.use('/api/scores',  scoresRouter(models));

// ── Health check ──────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: '1.0.0', timestamp: new Date().toISOString() });
});

// ── SPA fallback — toutes les routes non-API vers index.html ─────
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, '..', 'client', 'index.html'));
});

// ── Démarrage ─────────────────────────────────────────────────────
// Le serveur ne démarre que s'il est lancé directement (pas à l'import par les tests)
const PORT = process.env.PORT || 3000;
if (require.main === module) app.listen(PORT, () => {
  console.log(`🏟️  CYF — Challenge Your Fans`);
  console.log(`📡  Serveur démarré sur http://localhost:${PORT}`);
  console.log(`🎮  Admin : http://localhost:${PORT}/admin.html`);
  console.log(`👥  Jeu   : http://localhost:${PORT}/game.html`);
  if (auth.generatedPassword) {
    console.log('');
    console.log('⚠️   Aucun ADMIN_PASSWORD défini dans .env.');
    console.log(`🔑  Mot de passe admin temporaire (change à chaque démarrage) : ${auth.generatedPassword}`);
  }
});

app.locals.db = db;

module.exports = app;
