// Loaded by infra/scripts/atlas-apply.sh before an unchanged DM-10, DM-15 or DM-16 schema, when it
// is applied to the founder's Atlas cluster in development (decision 0095; request R-0002).
//
// Atlas refuses createRole and createUser from a shell, and each schema starts with them, then
// connects again as its migrator (DM-16 to a fixed local address). In development every service
// uses the founder's one Atlas login (decision 0094), so here:
//   - createRole and createUser are recorded, not sent;
//   - `new Mongo(...)` gives back the shell's own connection, whatever address it names;
//   - `auth(...)` succeeds on that connection, which is already authenticated.
// Everything else (collections, validators, indexes, seeds) runs exactly as the schema writes it.
// The data models' own users and roles are still made and tested in the throwaway containers.
(function () {
  var conn = db.getMongo();
  var SKIPPED = { createRole: 'role', createUser: 'user' };
  var skipped = [];
  var realRunCommand = DB.prototype.runCommand;
  DB.prototype.runCommand = function (cmd) {
    if (cmd !== null && typeof cmd === 'object') {
      var name = Object.keys(cmd)[0];
      if (Object.prototype.hasOwnProperty.call(SKIPPED, name)) {
        skipped.push(name + ' ' + cmd[name]);
        return { ok: 1 };
      }
    }
    return realRunCommand.apply(this, arguments);
  };
  DB.prototype.createRole = function (role) {
    skipped.push('createRole ' + role.role);
  };
  DB.prototype.createUser = function (user) {
    skipped.push('createUser ' + user.user);
  };
  DB.prototype.auth = function () {
    return 1;
  };
  var RealMongo = Mongo;
  Mongo = function () {
    return conn;
  };
  Mongo.prototype = RealMongo.prototype;
  KLK_ATLAS_SKIPPED = skipped;
})();
