import mariadb from 'mariadb';
import winston from 'winston';

const connectionOptions = (connectionUrl, options) => {
  if (!connectionUrl) {
    return {
      host: options.host || '127.0.0.1',
      port: options.port || 3306,
      user: options.user,
      password: options.password,
      database: options.db
    };
  }

  const url = new URL(connectionUrl);
  if (url.protocol !== 'mariadb:' && url.protocol !== 'mysql:') {
    throw new Error('MariaDB connection URL must use the mariadb:// or mysql:// protocol');
  }

  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1))
  };
};

const MariaDBDocumentStore = function (options) {
  this.expireJS = parseInt(options.expire, 10);

  const connectionUrl = process.env.DATABASE_URL || options.connectionUrl;
  this.pool = mariadb.createPool(connectionOptions(connectionUrl, options));
};

MariaDBDocumentStore.prototype = {
  set: function (key, data, callback, skipExpire) {
    var now = Math.floor(new Date().getTime() / 1000);
    var that = this;
    this.safeConnect(async function (err, connection) {
      if (err) { return callback(false); }

      try {
        await connection.query(
          'INSERT INTO entries (`key`, `value`, expiration) VALUES (?, ?, ?)',
          [key, data, that.expireJS && !skipExpire ? that.expireJS + now : null]
        );
      } catch (error) {
        connection.release();
        winston.error('error persisting value to mariadb', { error });
        return callback(false);
      }

      connection.release();
      callback(true);
    });
  },

  get: function (key, callback, skipExpire) {
    var now = Math.floor(new Date().getTime() / 1000);
    var that = this;
    this.safeConnect(async function (err, connection) {
      if (err) { return callback(false); }

      let rows;
      try {
        rows = await connection.query(
          'SELECT id, `value`, expiration FROM entries WHERE `key` = ? AND (expiration IS NULL OR expiration > ?)',
          [key, now]
        );
      } catch (error) {
        connection.release();
        winston.error('error retrieving value from mariadb', { error });
        return callback(false);
      }

      const entry = rows[0];
      try {
        callback(entry ? entry.value : false);
        if (entry && that.expireJS && !skipExpire) {
          try {
            await connection.query('UPDATE entries SET expiration = ? WHERE id = ?', [
              that.expireJS + now,
              entry.id
            ]);
          } catch (error) {
            winston.error('error updating value expiration in mariadb', { error });
          }
        }
      } finally {
        connection.release();
      }
    });
  },

  safeConnect: function (callback) {
    this.pool.getConnection().then(
      connection => callback(undefined, connection),
      error => {
        winston.error('error connecting to mariadb', { error });
        callback(error);
      }
    );
  }
};

export default MariaDBDocumentStore;
