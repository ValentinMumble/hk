'use strict';

// Volumio's own copy of kew: this plugin has no node_modules
var libQ = require('/volumio/node_modules/kew');

/** Adds the stage in asound/ to Volumio's sound chain while enabled: Volumio builds the chain, this only asks it to. */
function HkMeter(context) {
  this.context = context;
  this.commandRouter = context.coreCommand;
  this.logger = context.logger;
}

HkMeter.prototype.onVolumioStart = function () {
  return libQ.resolve();
};

HkMeter.prototype.onStart = function () {
  return this.rebuildChain();
};

HkMeter.prototype.onStop = function () {
  return this.rebuildChain();
};

HkMeter.prototype.rebuildChain = function () {
  this.logger.info('hk_meter: rebuilding the ALSA chain');

  return libQ.resolve(
    this.commandRouter.executeOnPlugin('audio_interface', 'alsa_controller', 'updateALSAConfigFile'),
  );
};

HkMeter.prototype.getConfigurationFiles = function () {
  return ['config.json'];
};

HkMeter.prototype.getUIConfig = function () {
  return libQ.resolve({sections: []});
};

module.exports = HkMeter;
