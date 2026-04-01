'use strict';

/*
 * Created with @iobroker/create-adapter v1.26.0
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
const utils = require('@iobroker/adapter-core');
// Load your modules here, e.g.:
// const fs = require("fs");
const axios = require('axios').default;
const {default: PQueue} = require('p-queue');
const schema = require('./lib/schema.js').schema;

class GoE extends utils.Adapter {
    /**
     * @param {Partial<utils.AdapterOptions>} [options={}]
     */
    constructor(options) {
        super({
            ...options,
            name: 'go-e',
        });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        // this.on("objectChange", this.onObjectChange.bind(this));
        // this.on("message", this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));

        // Ack alignment object
        this.ackObj = {};
    }

    /**
     * Is called when databases are connected and adapter received configuration.
     */
    async onReady() {
        // Initialize your adapter here
        this.log.info('Adapter is staring');

        // The adapters config (in the instance object everything under the attribute "native") is accessible via
        // this.config:
        this.log.info('Server: ' + this.config.serverName);
        this.log.info('Intervall: ' + this.config.serverInterval);

        // In order to get state updates, you need to subscribe to them. The following line adds a subscription for our variable we have created above.
        this.subscribeStates('Control.AccessState');
        this.subscribeStates('Control.AccessControl');
        this.subscribeStates('Control.ForceState');
        this.subscribeStates('Control.UsePVSurplusOnly');
        this.subscribeStates('Control.CurrentSetpoint');
        this.subscribeStates('Control.CurrentSetpointV1');
        this.subscribeStates('Control.MaxEnergyLoad');
        this.subscribeStates('Control.LogicMode');
        this.subscribeStates('Control.PhaseSwitchMode');
        this.subscribeStates('Control.UnlockSetting');
        this.subscribeStates('Control.StartTransaction');
        this.subscribeStates('Settings.CurrentLevel1');
        this.subscribeStates('Settings.CurrentLevel2');
        this.subscribeStates('Settings.CurrentLevel3');
        this.subscribeStates('Settings.CurrentLevel4');
        this.subscribeStates('Settings.CurrentLevel5');
        this.subscribeStates('Settings.Color.Idle');
        this.subscribeStates('Settings.Color.Charging');
        this.subscribeStates('Settings.Color.Finished');
        this.subscribeStates('Settings.Color.LedSaveEnergy');
        this.subscribeStates('Settings.Color.LedBrightness');

        // get updates from a foreign adapter if it is set in Settings
        if(this.config.powerFromBatteryForeignObjectID) {
            this.subscribeForeignStates(this.config.powerFromBatteryForeignObjectID);
            this.ackObj[this.config.powerFromBatteryForeignObjectID] = this.config.powerFromBatteryForeignObjectAck;
            this.log.debug('Subscribe foreign object ' + this.config.powerFromBatteryForeignObjectID);
        }

        if(this.config.powerFromPVForeignObjectID) {
            this.subscribeForeignStates(this.config.powerFromPVForeignObjectID);
            this.ackObj[this.config.powerFromPVForeignObjectID] = this.config.powerFromPVForeignObjectAck;
            this.log.debug('Subscribe foreign object ' + this.config.powerFromPVForeignObjectID);
        }

        if(this.config.powerToGridForeignObjectID) {
            this.subscribeForeignStates(this.config.powerToGridForeignObjectID);
            this.ackObj[this.config.powerToGridForeignObjectID] = this.config.powerToGridForeignObjectAck;
            this.log.debug('Subscribe foreign object ' + this.config.powerToGridForeignObjectID);
        }

        // setup axios
        axios.defaults.baseURL = 'http://' + this.config.serverName;

        // Get all Information for the first time.
        await this.getStateFromDevice();

        // Start the Adapter to sync in the interval
        this.intervalStateUpdate = setInterval(async () => { await this.getStateFromDevice(); }, this.config.serverInterval * 1000);

        // Start the writeIds interval, used for PVSurplus
        this.intervalWriteIds = setInterval(async () => { await this.writeIds(); }, 4 * 1000);
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     * @param {() => void} callback
     */
    onUnload(callback) {
        try {
            // Here you must clear all timeouts or intervals that may still be active
            // clearTimeout(timeout1);
            // clearTimeout(timeout2);
            // ...
            // clearInterval(interval1);
            // @ts-ignore
            clearInterval(this.intervalStateUpdate);
            clearInterval(this.intervalWriteIds);
            callback();
        } catch (e) {
            callback();
            this.log.silly('callback ' + e);
        }
    }

    /**
     * Is called if a subscribed state changes
     * @param {string} id
     * @param {ioBroker.State | null | undefined} state
     */
    async onStateChange(id, state) {

        let valueArr = [];

        if (state) {
            // The state was changed
            if (!state.ack) {
                // If it is already acknowledged, we dont have to send it to the go-eCharger device. Or have to handle the change.
                this.log.silly(`state ${id} changed: ${state.val} (ack = ${state.ack}) namespace: ` + this.namespace);

                // Handle null values with the rejection
                if(state.val === null) {
                    this.log.warn('Not able to handle null Values in ' + id);
                    return;
                }
                switch (id) {
                    case this.namespace + '.Control.AccessState':
                        if(parseInt(state.val.toString()) == 0 || parseInt(state.val.toString(), 10) == 1 || parseInt(state.val.toString(), 10) == 2 ) {
                            this.setValueAPIV1('ast', parseInt(state.val.toString(), 10));
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' in ' + id);
                        }
                        break;
                    case this.namespace + '.Control.AccessControl':
                        if(parseInt(state.val.toString()) == 0 || parseInt(state.val.toString(), 10) == 1) {
                            this.setValueAPIV2('acs', parseInt(state.val.toString(), 10),'Control.AccessControl');
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' in ' + id);
                        }
                        break;
                    case this.namespace + '.Control.CurrentSetpoint':
                        this.setValueAPIV2('amp', parseInt(state.val.toString(), 10), 'Control.CurrentSetpoint');
                        break;
                    case this.namespace + '.Control.CurrentSetpointV1':
                        this.setValueAPIV1('amx', parseInt(state.val.toString(), 10));
                        break;
                    case this.namespace + '.Control.ForceState':
                        if(parseInt(state.val.toString()) == 0 || parseInt(state.val.toString(), 10) == 1 || parseInt(state.val.toString(), 10) == 2 ) {
                            this.setValueAPIV2('frc', parseInt(state.val.toString(), 10), 'Control.ForceState');
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' in ' + id);
                        }
                        break;
                    case this.namespace + '.Control.UsePVSurplusOnly':
                        this.setValueAPIV2('fup', state.val, 'Control.UsePVSurplusOnly');
                        break;
                    case this.namespace + '.Control.LogicMode':
                        if(parseInt(state.val.toString()) == 3 || parseInt(state.val.toString(), 10) == 4 || parseInt(state.val.toString(), 10) == 5 ) {
                            this.setValueAPIV2('lmo', parseInt(state.val.toString(), 10), 'Control.LogicMode');
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' in ' + id);
                        }
                        break;
                    case this.namespace + '.Control.PhaseSwitchMode':
                        if(parseInt(state.val.toString()) === 0 || parseInt(state.val.toString()) === 1 || parseInt(state.val.toString()) == 2 ) {
                            this.setValueAPIV2('psm', parseInt(state.val.toString(), 10), 'Control.PhaseSwitchMode');
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' into ' + id + ' (psm)');
                        }
                        break;
                    case this.namespace + '.Control.UnlockSetting':
                        if(parseInt(state.val.toString()) === 0 || parseInt(state.val.toString()) === 1 || parseInt(state.val.toString()) == 2 ) {
                            this.setValueAPIV2('ust', parseInt(state.val.toString(), 10), 'Control.UnlockSetting');
                        } else {
                            this.log.warn('Could not set value ' + state.val.toString() + ' into ' + id);
                        }
                        break;
                    case this.namespace + '.Control.MaxEnergyLoad':
                        this.setValueAPIV2('dwo', parseInt(state.val.toString(), 10) * 1000, 'Control.MaxEnergyLoad');
                        break;
                    case this.namespace + '.Control.StartTransaction':
                        this.setValueAPIV2('trx', parseInt(state.val.toString(), 10), 'Control.StartTransaction');
                        break;
                    case this.namespace + '.Settings.CurrentLevel1':
                        valueArr = await this.getCurrentAmpLevelArray();
                        valueArr[0] = parseInt(state.val.toString(), 10);
                        this.setValueAPIV2('clp', valueArr, 'Settings.CurrentLevel1');
                        break;
                    case this.namespace + '.Settings.CurrentLevel2':
                        valueArr = await this.getCurrentAmpLevelArray();
                        valueArr[1] = parseInt(state.val.toString(), 10);
                        this.setValueAPIV2('clp', valueArr, 'Settings.CurrentLevel2');
                        break;
                    case this.namespace + '.Settings.CurrentLevel3':
                        valueArr = await this.getCurrentAmpLevelArray();
                        valueArr[2] = parseInt(state.val.toString(), 10);
                        this.setValueAPIV2('clp', valueArr, 'Settings.CurrentLevel3');
                        break;
                    case this.namespace + '.Settings.CurrentLevel4':
                        valueArr = await this.getCurrentAmpLevelArray();
                        valueArr[3] = parseInt(state.val.toString(), 10);
                        this.setValueAPIV2('clp', valueArr, 'Settings.CurrentLevel4');
                        break;
                    case this.namespace + '.Settings.CurrentLevel5':
                        valueArr = await this.getCurrentAmpLevelArray();
                        valueArr[4] = parseInt(state.val.toString(), 10);
                        this.setValueAPIV2('clp', valueArr, 'Settings.CurrentLevel5');
                        break;
                    case this.namespace + '.Settings.Color.Idle':
                        // @ts-ignore // Check off null is done
                        this.setValueAPIV2('cid', state.val.toString() !== null ? state.val.toString() : '#4000ff', 'Settings.Color.Idle');
                        break;
                    case this.namespace + '.Settings.Color.Charging':
                        // @ts-ignore // Check off null is done
                        this.setValueAPIV2('cch', state.val.toString() !== null ? state.val.toString() : '#f6ff', 'Settings.Color.Charging');
                        break;
                    case this.namespace + '.Settings.Color.Finished':
                        // @ts-ignore // Check off null is done
                        this.setValueAPIV2('cfi', state.val.toString() !== null ? state.val.toString() : '#ff00', 'Settings.Color.Finished');
                        break;
                    case this.namespace + '.Settings.Color.LedSaveEnergy':
                        this.setValueAPIV2('lse', state.val, 'Settings.Color.LedSaveEnergy');
                        break;
                    case this.namespace + '.Settings.Color.LedBrightness':
                        this.setValueAPIV2('lbr', parseInt(state.val.toString(), 10), 'Settings.Color.LedBrightness');
                        break;
                    case this.config.powerToGridForeignObjectID:
                    case this.config.powerFromBatteryForeignObjectID:
                    case this.config.powerFromPVForeignObjectID:
                        if(this.ackObj[id] === false) {
                            this.log.silly('Will work on ' + id + ' becase ack is ' + state.ack + ' and should be ' + this.ackObj[id]);

                            // ToDo: brauch ich das noch hier?

                        } else {
                            this.log.silly('Will NOT work on ' + id + ' becase ack is ' + state.ack + ' and should be ' + this.ackObj[id]);
                        }
                        break;
                    default:
                        this.log.error('Not developed function to write ' + id + ' with state ' + state.val.toString());
                }
            } else {
                // Ack = true
                switch (id) {
                    case this.config.powerToGridForeignObjectID:
                    case this.config.powerFromBatteryForeignObjectID:
                    case this.config.powerFromPVForeignObjectID:
                        this.log.silly(`state ${id} changed: ${state.val} (ack = ${state.ack}) namespace: ` + this.namespace);
                        if(this.ackObj[id] === true) {
                            this.log.silly('Will work on ' + id + ' becase ack is ' + state.ack + ' and should be ' + this.ackObj[id]);

                            // ToDo: brauch ich das noch hier?
                        } else {
                            this.log.silly('Will NOT work on ' + id + ' becase ack is ' + state.ack + ' and should be ' + this.ackObj[id]);
                        }
                        break;
                }

            }
        } else {
            // The state was deleted
            this.log.info(`state ${id} deleted`);
        }
    }

    /**
     * This function get the JSON Object from the go-E Charger status API
     */
    async getStateFromDevice() {
        await this.ReadAPIV2();
        await this.ReadAPIV1();
    }

    async ReadAPIV2() {

        const StatisticsValues = ['eto','wh'];
        const StatusValues = ['adi', 'acu', 'alw','amt','car','cbl','cus','err','ffb','fsp','lccfc','lccfi','lcctc','lck','lfspt','modelStatus','pha','pwm','rbc','rbt','rfb','utc','tds','tof','tse','tsss', 'pvopt_averagePGrid'];
        const ControlValues = ['acp','acs','ama','amp','dwo','fmt','frc','fst','fup','lmo','mca','mci','mcpd','mptwt','mpwst','psh','psm','psmd','sdp','sh','spl3','ust','trx'];
        const DeviceInfoValues = ['fwv','sse','oem','fna','typ','var'];
        const SettingsValues = ['cch','cfi','cid','cwc','lbr','lse','clp'];
        const Temperatures = ['tma'];
        const EnergyValues = ['pha','nrg','nmo'];
        const RFIDValues = ['cards'];
        const WIFIValues = ['wst','ccw','wcb','wsms'];
        const PowerManagementValues = ['loe','lof','log','lop','lot','loty'];

        // Get parameters from API v2

        const queryStr = StatisticsValues.join(',') + ',' + StatusValues.join(',') + ',' + ControlValues.join(',') + ',' + DeviceInfoValues.join(',') + ',' + SettingsValues.join(',') + ',' +
                         Temperatures.join(',') + ',' + EnergyValues.join(',') + ',' + RFIDValues.join(',') + ',' + WIFIValues.join(',') + ',' + PowerManagementValues.join(',');

        this.log.debug(`http://${this.config.serverName}/api/status?filter=${queryStr}`);

        axios.get(`/api/status?filter=${queryStr}`)
            .then((o) => {
                this.log.silly('Response: ' + o.status + ' - ' + o.statusText + ' with data as ' + typeof o.data);
                this.log.debug(JSON.stringify(o.data));
                this.processStatusObjectAPIV2(o.data);
            })
            .catch((e) => {
                this.log.error(e);
            });
    }

    async ReadAPIV1() {

        // Get all attributes from API-V1

        axios.defaults.baseURL = 'http://' + this.config.serverName;
        await axios.get('/status')
            .then((o) => {
                this.log.silly('Response: ' + o.status + ' - ' + o.statusText + ' with data as ' + typeof o.data);
                this.log.debug(JSON.stringify(o.data));
                if(typeof o.data != 'object') {
                    this.log.error('Respose id type ' + (typeof o.data) + '; ' + JSON.stringify(o.data));
                } else {
                    const validation = schema.validate(o.data,{abortEarly: false});
                    // @ts-ignore
                    if (validation.error != undefined && (validation.error || validation.value === undefined)) {
                        if (validation.value === undefined) {
                            this.log.error('API send no content');
                        } else {
                            this.log.error('API response validation error: ' + JSON.stringify(validation.error.details));
                            this.log.info(JSON.stringify(validation.error._original));
                        }
                    } else {
                        this.processStatusObjectAPIV1(o.data);
                    }
                }
                this.setState('info.connection', true, true);
            })
            .catch(e => {
                if(e.code ==  'ENOTFOUND') {
                    this.setState('info.connection', false, true);
                    this.log.warn('Host not found: ' + this.config.serverName);
                } else if(e.code == 'EAI_AGAIN') {
                    this.setState('info.connection', false, true);
                    this.log.warn('Network/DNS broken to: ' + this.config.serverName);
                } else if(e.code == 'ECONNRESET') {
                    this.setState('info.connection', false, true);
                    this.log.warn('Cant connect to host ' + this.config.serverName);
                } else if(e.code == 'EHOSTUNREACH') {
                    this.setState('info.connection', false, true);
                    this.log.warn('Can not route to the host ' + this.config.serverName);
                } else if (e.response && e.response.status === 404) {
                    this.setState('info.connection', false, true);
                    this.log.warn('Adapter not ready ' + this.config.serverName);
                } else {
                    this.log.error(e.message);
                }
            });
    }

    /**
     * This function is writing the IDS endpoint on the go-e adapter based to given attributes
     *
     *  ids {"pGrid": -1000., "pPv": 1400., "pAkku": 0.}
     *      pGrid = Leistung am Zähler, total Import oder total Export, inkl. Charger Leistung
     *              0_userdata.0.WallBoxControl.PowerToGrid negated
     *              -> Bezug negativ (negated = positiv)
     *              -> Einspeisung positiv (negated negativ)
     *
     *      pPv = aktuelle Solarleistung
     *              0_userdata.0.WallBoxControl.PowerFromPV
     *
     *      pAkku = Leistung zur/von Batterie, negativ = Batterie wird geladen
     *              0_userdata.0.WallBoxControl.PowerFromBattery
     *              verwende ich erstmal nicht
     */
    async writeIds() {

        const ModeState = await this.getStateAsync('Control.LogicMode');
        if(ModeState !== undefined && ModeState != null && ModeState.val != null) {

            const Mode = parseInt(ModeState.val.toString());
            if( Mode !== 4) {
                this.log.debug('Mode is not ECO-Mode, exit writeIds. Mode = ' + Mode);
                return;
            }

            let powerToGrid = await this.getNumberFromForeignObjectId(this.config.powerToGridForeignObjectID);
            let powerFromPV = await this.getNumberFromForeignObjectId(this.config.powerFromPVForeignObjectID);
            let powerfromBattery = await this.getNumberFromForeignObjectId(this.config.powerFromBatteryForeignObjectID);

            if(this.config.powerToGridForeignObjectNegate) {
                powerToGrid = powerToGrid * -1;
                this.log.silly('Negate watts of PowerToGrid; new: ' + powerToGrid);
            }
            if(this.config.powerFromBatteryForeignObjectNegate) {
                powerfromBattery = powerfromBattery * -1;
                this.log.silly('Negate watts of PowerFromBattery; new: ' + powerfromBattery);
            }
            if(this.config.powerFromPVForeignObjectNegate) {
                powerFromPV = powerFromPV * -1;
                this.log.silly('Negate watts of PowerFromPV; new: ' + powerFromPV);
            }
            const idsDataObj =  {
                pGrid: powerToGrid,
                pAkku: 0,       //powerfromBattery
                pPv: powerFromPV
            };

            axios.get('/api/set?ids=' + JSON.stringify(idsDataObj))
                .then((res) => {
                    this.log.debug('Wrote ids Object: ' + JSON.stringify(idsDataObj) + ' with response ' + JSON.stringify(res.data));
                })
                .catch((e) => {
                    this.log.warn('Was not able to write ids: ' + JSON.stringify(idsDataObj) + '; Error: ' + e.message);
                });
        }
    }

    /**
     * Process a default status response as descibed in the api documentation of go-eCharger
     * @param {object} o
     */
    async processStatusObjectAPIV2(o) {
        try {
            // Const for variable pha
            const postContactorPhase1 = 1;
            const postContactorPhase2 = 2;
            const postContactorPhase3 = 4;
            const preContactorPhase1 = 8;
            const preContactorPhase2 = 16;
            const preContactorPhase3 = 32;

            let valueArr = [];

            // Allows only 4 asnychronous calls others are queued
            const queue = new PQueue({concurrency: 4});

            for (const [key, value] of Object.entries(o)) {
                //console.log(`${key}: ${value}`);
                switch (key) {
                    // Statistics
                    case 'eto':
                        await queue.add(() => this.setState('Statistics.LifetimeLoaded', { val: o.eto / 1000, ack: true }));
                        break;
                    case 'wh':
                        await queue.add(() => this.setState('Statistics.EnergyLoaded', { val: o.wh / 1000, ack: true }));
                        break;
                    // Status
                    case 'adi':
                        await queue.add(() => this.setState('Status.AdapterType', { val: parseInt(o.adi, 10), ack: true }));
                        break;
                    case 'acu':
                        await queue.add(() => this.setState('Status.AmpereAllowed', { val: parseInt(o.acu, 10), ack: true }));
                        break;
                    case 'alw':
                        await queue.add(() => this.setState('Status.IsChargingAllowed', { val: + o.alw, ack: true }));  // API-V2 (Convert to Integer by using +)
                        break;
                    case 'amt':
                        await queue.add(() => this.setState('Status.AvailableAmpere', { val: parseInt(o.amt, 10), ack: true }));
                        break;
                    case 'car':
                        await queue.add(() => this.setState('Status.Car', { val: parseInt(o.car, 10), ack: true }));
                        break;
                    case 'cbl':
                        await queue.add(() => this.setState('Status.CableAmpereCode', { val: parseInt(o.cbl), ack: true }));
                        break;
                    case 'cus':
                        await queue.add(() => this.setState('Status.CableLock', { val: parseInt(o.cus), ack: true }));
                        break;
                    case 'err':
                        await queue.add(() => this.setState('Status.Error', { val: parseInt(o.err, 10), ack: true }));
                        break;
                    case 'ffb':
                        await queue.add(() => this.setState('Status.LockFeedback', { val: parseInt(o.ffb, 10), ack: true }));
                        break;
                    case 'fsp':
                        await queue.add(() => this.setState('Status.IsForceSinglePhase', { val: + o.fsp, ack: true }));     // API-V2 (Convert to Integer by using +)
                        break;
                    case 'lccfc':
                        await queue.add(() => this.setState('Status.LastStateChangedFromCharging', { val: parseInt(o.lccfc, 10), ack: true }));
                        break;
                    case 'lccfi':
                        await queue.add(() => this.setState('Status.LastStateChangedFromIdle', { val: parseInt(o.lccfi, 10), ack: true }));
                        break;
                    case 'lcctc':
                        await queue.add(() => this.setState('Status.LastStateChangedToCharging', { val: parseInt(o.lcctc, 10), ack: true }));
                        break;
                    case 'lck':
                        await queue.add(() => this.setState('Status.EffectiveLockSetting', { val: parseInt(o.lck, 10), ack: true }));
                        break;
                    case 'lfspt':
                        await queue.add(() => this.setState('Status.LastForceSinglePhaseToggle', { val: parseInt(o.lfspt, 10), ack: true }));
                        break;
                    case 'modelStatus':
                        await queue.add(() => this.setState('Status.ModelStatus', { val: parseInt(o.modelStatus, 10), ack: true }));
                        break;
                    case 'pha':
                        try {
                            // Split phases in single states
                            await queue.add(() => this.setState('Energy.Phase1.PreContactorActive',   { val: o.pha[3], ack: true}));
                            await queue.add(() => this.setState('Energy.Phase1.PostContactorActive',  { val: o.pha[0], ack: true}));
                            await queue.add(() => this.setState('Energy.Phase2.PreContactorActive',   { val: o.pha[4], ack: true}));
                            await queue.add(() => this.setState('Energy.Phase2.PostContactorActive',  { val: o.pha[1], ack: true}));
                            await queue.add(() => this.setState('Energy.Phase3.PreContactorActive',   { val: o.pha[5], ack: true}));
                            await queue.add(() => this.setState('Energy.Phase3.PostContactorActive',  { val: o.pha[2], ack: true}));
                        } catch (e) {
                            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
                            this.log.warn('Cloud not evaluate pha array, because of error ' + errMsg);
                        }
                        break;
                    case 'pvopt_averagePGrid':
                        await queue.add(() => this.setState('Status.PVOptGridAverage', { val: o.pvopt_averagePGrid, ack: true }));
                        break;
                    case 'pwm':
                        await queue.add(() => this.setState('Status.PhaseWishMode', { val: parseInt(o.pwm, 10), ack: true }));
                        break;
                    case 'rbc':
                        await queue.add(() => this.setState('Status.RebootCounter', { val: parseInt(o.rbc, 10), ack: true }));
                        break;
                    case 'rbt':
                        await queue.add(() => this.setState('Status.RebootTime', { val: parseInt(o.rbt, 10), ack: true }));
                        break;
                    case 'rfb':
                        await queue.add(() => this.setState('Status.RelayFeedback', { val: parseInt(o.rfb, 10), ack: true }));
                        break;
                    case 'utc':
                        await queue.add(() => this.setState('Status.UTCTime', { val: o.utc, ack: true }));
                        break;
                    case 'tds':
                        await queue.add(() => this.setState('Status.DaylightSavingTimeMode', { val: parseInt(o.tds, 10), ack: true }));
                        break;
                    case 'tof':
                        await queue.add(() => this.setState('Status.TimeOffset', { val: parseInt(o.tof, 10), ack: true}));
                        break;
                    case 'tse':
                        await queue.add(() => this.setState('Status.IsNTPEnabled', { val: o.tse, ack: true}));
                        break;
                    case 'tsss':
                        await queue.add(() => this.setState('Status.NTPSyncStatus', { val: parseInt(o.tsss, 10), ack: true}));
                        break;
                    // Control
                    case 'acp':
                        await queue.add(() => this.setState('Control.AllowChargeBreaks', { val: o.acp, ack: true }));
                        break;
                    case 'acs':
                        await queue.add(() => this.setState('Control.AccessControl', { val: parseInt(o.acs, 10), ack: true}));
                        break;
                    case 'ama':
                        await queue.add(() => this.setState('Control.MaxCurrent', { val: parseInt(o.ama, 10), ack: true}));
                        break;
                    case 'amp':
                        await queue.add(() => this.setState('Control.CurrentSetpoint', { val: parseInt(o.amp, 10), ack: true}));
                        break;
                    case 'dwo':
                        await queue.add(() => this.setState('Control.MaxEnergyLoad', { val: o.dwo / 1000, ack: true }));
                        break;
                    case 'fmt':
                        await queue.add(() => this.setState('Control.MinChargeTime', { val: o.fmt / 1000, ack: true}));
                        break;
                    case 'frc':
                        await queue.add(() => this.setState('Control.ForceState', { val: parseInt(o.frc, 10), ack: true}));
                        break;
                    case 'fst':
                        await queue.add(() => this.setState('Control.StartPower', { val: o.fst, ack: true }));
                        break;
                    case 'fup':
                        await queue.add(() => this.setState('Control.UsePVSurplusOnly', { val: o.fup, ack: true}));
                        break;
                    case 'lmo':
                        await queue.add(() => this.setState('Control.LogicMode', { val: parseInt(o.lmo, 10), ack: true}));
                        break;
                    case 'mca':
                        await queue.add(() => this.setState('Control.MinChargeCurrent', { val: parseInt(o.mca, 10), ack: true}));
                        break;
                    case 'mci':
                        await queue.add(() => this.setState('Control.MinChargeInterval', { val: o.mci / 1000, ack: true}));
                        break;
                    case 'mcpd':
                        await queue.add(() => this.setState('Control.MinChargeBreakDuration', { val: o.mcpd / 1000, ack: true}));
                        break;
                    case 'mptwt':
                        await queue.add(() => this.setState('Control.MinPhaseToggleWaitTime', { val: o.mptwt / 1000, ack: true}));
                        break;
                    case 'mpwst':
                        await queue.add(() => this.setState('Control.MinPhaseWishSwitchTime', { val: o.mpwst / 1000, ack: true}));
                        break;
                    case 'psh':
                        await queue.add(() => this.setState('Control.PhaseSwitchHysteresis', { val: o.psh, ack: true }));
                        break;
                    case 'psm':
                        await queue.add(() => this.setState('Control.PhaseSwitchMode', { val: parseInt(o.psm, 10), ack: true}));
                        break;
                    case 'psmd':
                        await queue.add(() => this.setState('Control.ForceSinglePhaseDuration', { val: o.psmd / 1000, ack: true}));
                        break;
                    case 'sdp':
                        await queue.add(() => this.setState('Control.ButtonAllowForceCharge', { val: parseInt(o.sdp, 10), ack: true}));
                        break;
                    case 'sh':
                        await queue.add(() => this.setState('Control.StopHysteresis', { val: o.sh, ack: true }));
                        break;
                    case 'spl3':
                        await queue.add(() => this.setState('Control.3PhaseSwitchLevel', { val: parseInt(o.spl3, 10), ack: true }));
                        break;
                    case 'ust':
                        await queue.add(() => this.setState('Control.UnlockSetting', { val: parseInt(o.ust, 10), ack: true}));
                        break;
                    case 'trx':
                        await queue.add(() => this.setState('Control.StartTransaction', { val: parseInt(o.trx, 10), ack: true}));
                        break;
                    // DeviceInfo
                    case 'fwv':
                        await queue.add(() => this.setState('DeviceInfo.FirmwareVersion', { val: o.fwv, ack: true }));
                        break;
                    case 'sse':
                        await queue.add(() => this.setState('DeviceInfo.SerialNumber', { val: o.sse, ack: true }));
                        break;
                    case 'oem':
                        await queue.add(() => this.setState('DeviceInfo.OEM', { val: o.oem, ack: true }));
                        break;
                    case 'fna':
                        await queue.add(() => this.setState('DeviceInfo.NameOfCharger', { val: o.fna, ack: true }));
                        break;
                    case 'typ':
                        await queue.add(() => this.setState('DeviceInfo.DeviceType', { val: o.typ, ack: true }));
                        break;
                    case 'var':
                        await queue.add(() => this.setState('DeviceInfo.DeviceVariant', { val: parseInt(o.var, 10), ack: true}));
                        break;
                    // Settings
                    case 'cch':
                        await queue.add(() => this.setState('Settings.Color.Charging', { val: o.cch, ack: true }));
                        break;
                    case 'cfi':
                        await queue.add(() => this.setState('Settings.Color.Finished', { val: o.cfi, ack: true }));
                        break;
                    case 'cid':
                        await queue.add(() => this.setState('Settings.Color.Idle', { val: o.cid, ack: true }));
                        break;
                    case 'cwc':
                        await queue.add(() => this.setState('Settings.Color.WaitForCar', { val: o.cwc, ack: true }));
                        break;
                    case 'lbr':
                        await queue.add(() => this.setState('Settings.Color.LedBrightness', { val: parseInt(o.lbr, 10), ack: true }));
                        break;
                    case 'lse':
                        await queue.add(() => this.setState('Settings.Color.LedSaveEnergy', { val: o.lse, ack: true }));
                        break;
                    case 'clp':
                        try {
                            // preset all to 0
                            await queue.add(() => this.setState('Settings.CurrentLevel1', { val: 0, ack: true }));
                            await queue.add(() => this.setState('Settings.CurrentLevel2', { val: 0, ack: true }));
                            await queue.add(() => this.setState('Settings.CurrentLevel3', { val: 0, ack: true }));
                            await queue.add(() => this.setState('Settings.CurrentLevel4', { val: 0, ack: true }));
                            await queue.add(() => this.setState('Settings.CurrentLevel5', { val: 0, ack: true }));

                            valueArr = o.clp.toString().split(',');

                            for(let i = 0; i < valueArr.length; i++) {
                                switch(i) {
                                    case 0:
                                        await queue.add(() => this.setState('Settings.CurrentLevel1', { val: Number(valueArr[i]), ack: true }));
                                        break;
                                    case 1:
                                        await queue.add(() => this.setState('Settings.CurrentLevel2', { val: Number(valueArr[i]), ack: true }));
                                        break;
                                    case 2:
                                        await queue.add(() => this.setState('Settings.CurrentLevel3', { val: Number(valueArr[i]), ack: true }));
                                        break;
                                    case 3:
                                        await queue.add(() => this.setState('Settings.CurrentLevel4', { val: Number(valueArr[i]), ack: true }));
                                        break;
                                    case 4:
                                        await queue.add(() => this.setState('Settings.CurrentLevel5', { val: Number(valueArr[i]), ack: true }));
                                        break;
                                    default:
                                        break;
                                }
                            }
                        } catch (e) {
                            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
                            this.log.warn('Cloud not store current level settings array to single values, because of error ' + errMsg);
                        }
                        break;
                    // Temperatures
                    case 'tma':
                        try {
                            valueArr = o.tma.toString().split(',');

                            for(let i = 0; i<valueArr.length; i++) {

                                const tmpObj = await this.getObjectAsync('Temperatures.Temperature' + (i+1));

                                this.log.silly('Temperatures.Temperature' + (i+1) + ': ' + JSON.stringify(tmpObj));

                                if ( tmpObj == null) {
                                    const obj = {
                                        name:       'Temperature' + (i+1),
                                        type:       'number',
                                        read:       true,
                                        write:      false,
                                        role:       'value.temperature',
                                        desc:       'Temperature Sensor',
                                        unit:       '°C'
                                    };

                                    this.log.info('Object not found, try to create: Temperatures.Temperature' + (i+1));
                                    // @ts-ignore
                                    this.createState('', 'Temperatures', 'Temperature' + (i+1), obj, {id: '', property: ''} , (e, o) => {
                                        this.log.debug('Callback with ' + JSON.stringify(o) + ' Error: ' + JSON.stringify(e));
                                    });
                                } else {
                                    await queue.add(() => this.setState('Temperatures.Temperature' + (i+1), { val: Number(valueArr[i]), ack: true}));
                                }
                            }
                        } catch (e) {
                            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
                            this.log.warn('Cloud not store temperature array to single values, because of error ' + errMsg);
                        }
                        break;
                    // Energy
                    case 'nrg':
                        await queue.add(() => this.setState('Energy.Phase1.Voltage', { val: parseInt(o.nrg[0], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase2.Voltage', { val: parseInt(o.nrg[1], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase3.Voltage', { val: parseInt(o.nrg[2], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Neutral.Voltage',{ val: parseInt(o.nrg[3], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase1.Current', { val: parseInt(o.nrg[4], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase2.Current', { val: parseInt(o.nrg[5], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase3.Current', { val: parseInt(o.nrg[6], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase1.Power',   { val: (o.nrg[7] / 1000), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase2.Power',   { val: (o.nrg[8] / 1000), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase3.Power',   { val: (o.nrg[9] / 1000), ack: true }));
                        await queue.add(() => this.setState('Energy.Neutral.Power',  { val: (o.nrg[10] / 1000), ack: true }));
                        await queue.add(() => this.setState('Energy.TotalPower',     { val: (o.nrg[11] / 1000), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase1.PowerCoefficient',  { val: parseInt(o.nrg[12], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase2.PowerCoefficient',  { val: parseInt(o.nrg[13], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Phase3.PowerCoefficient',  { val: parseInt(o.nrg[14], 10), ack: true }));
                        await queue.add(() => this.setState('Energy.Neutral.PowerCoefficient', { val: parseInt(o.nrg[15], 10), ack: true }));
                        break;
                    case 'nmo':
                        await queue.add(() => this.setState('Energy.NorwayMode', { val: parseInt(o.nmo, 10), ack: true }));
                        break;
                    // RFID
                    case 'cards':
                        try {
                            await queue.add(() => this.setState('RFID.Badges.1.Consumption', { val: o.cards[0].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.1.IsConfigured', { val: o.cards[0].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.1.Name', { val: o.cards[0].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.2.Consumption', { val: o.cards[1].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.2.IsConfigured', { val: o.cards[1].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.2.Name', { val: o.cards[1].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.3.Consumption', { val: o.cards[2].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.3.IsConfigured', { val: o.cards[2].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.3.Name', { val: o.cards[2].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.4.Consumption', { val: o.cards[3].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.4.IsConfigured', { val: o.cards[3].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.4.Name', { val: o.cards[3].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.5.Consumption', { val: o.cards[4].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.5.IsConfigured', { val: o.cards[4].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.5.Name', { val: o.cards[4].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.6.Consumption', { val: o.cards[5].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.6.IsConfigured', { val: o.cards[5].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.6.Name', { val: o.cards[5].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.7.Consumption', { val: o.cards[6].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.7.IsConfigured', { val: o.cards[6].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.7.Name', { val: o.cards[6].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.8.Consumption', { val: o.cards[7].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.8.IsConfigured', { val: o.cards[7].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.8.Name', { val: o.cards[7].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.9.Consumption', { val: o.cards[8].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.9.IsConfigured', { val: o.cards[8].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.9.Name', { val: o.cards[8].name, ack: true }));

                            await queue.add(() => this.setState('RFID.Badges.10.Consumption', { val: o.cards[9].energy / 1000, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.10.IsConfigured', { val: o.cards[9].cardId, ack: true }));
                            await queue.add(() => this.setState('RFID.Badges.10.Name', { val: o.cards[9].name, ack: true }));
                        }
                        catch (e) {
                            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
                            this.log.warn('Cloud not store cards array to single values, because of error ' + errMsg);
                        }
                        break;
                    // WIFI
                    case 'wst':
                        await queue.add(() => this.setState('WIFI.State', { val: parseInt(o.wst, 10), ack: true }));
                        break;
                    case 'wcb':
                        await queue.add(() => this.setState('WIFI.MAC_ADR', { val: o.wcb, ack: true }));
                        break;
                    case 'wsms':
                        await queue.add(() => this.setState('WIFI.StateMachineState', { val: parseInt(o.wsms, 10), ack: true }));
                        break;
                    case 'ccw':
                        if(o.ccw !== undefined && o.ccw != null) {

                            await queue.add(() => this.setState('WIFI.SSID', { val: o.ccw.ssid, ack: true }));
                            await queue.add(() => this.setState('WIFI.EncryptionType', { val: parseInt(o.ccw.encryptionType, 10), ack: true }));
                            await queue.add(() => this.setState('WIFI.IPAddress', { val: o.ccw.ip, ack: true }));
                            await queue.add(() => this.setState('WIFI.Netmask', { val: o.ccw.netmask, ack: true }));
                        }
                        break;
                    // PowerManagement
                    case 'loe':
                        await queue.add(() => this.setState('PowerManagement.IsEnabled', { val: o.loe, ack: true }));
                        break;
                    case 'lof':
                        await queue.add(() => this.setState('PowerManagement.FallbackCurrent', { val: parseInt(o.lof, 10), ack: true }));
                        break;
                    case 'log':
                        await queue.add(() => this.setState('PowerManagement.GroupId', { val: o.log, ack: true }));
                        break;
                    case 'lop':
                        await queue.add(() => this.setState('PowerManagement.Priority', { val: parseInt(o.lop, 10), ack: true }));
                        break;
                    case 'lot':
                        await queue.add(() => this.setState('PowerManagement.TotalCurrent', { val: parseInt(o.lot, 10), ack: true }));
                        break;
                    case 'loty':
                        await queue.add(() => this.setState('PowerManagement.Type', { val: parseInt(o.loty, 10), ack: true }));
                        break;
                    default:
                        this.log.info('Not supported key: ' + key);
                }
            }
            // Write the whole object for debugging in a State
            await queue.add(() => this.setState('stateObject', { val: JSON.stringify(o), ack: true }));

        } catch(e) {
            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
            const errStack = e instanceof Error ? e.stack : '';
            this.log.warn('Error in go.e processStatusObjectAPIV2: ' + JSON.stringify(errMsg) + '; Stack: ' + errStack);
        }
    }

    /**
     * Process a default status response as descibed in the api documentation of go-eCharger
     * @param {object} o
     */
    async processStatusObjectAPIV1(o) {
        try {
            // Allows only 4 asnychronous calls others are queued
            const queue = new PQueue({concurrency: 4});

            for (const [key, value] of Object.entries(o)) {
                //console.log(`${key}: ${value}`);
                switch (key) {
                    case 'amx':
                        if(o.amx === undefined || o.amx == null) {
                            await queue.add(() => this.setState('Control.CurrentSetpointV1', { val: parseInt(o.amp, 10), ack: true }));
                        } else {
                            await queue.add(() => this.setState('Control.CurrentSetpointV1', { val: parseInt(o.amx, 10), ack: true }));
                        }
                        break;
                    case 'ast':
                        await queue.add(() => this.setState('Control.AccessState', { val: parseInt(o.ast, 10), ack: true }));
                        break;
                    case 'uby':
                        await queue.add(() => this.setState('Status.UnlockedBy', { val: parseInt(o.uby, 10), ack: true }));
                        break;
                    default:
                        break;
                }
            }
        } catch(e) {
            const errMsg = e instanceof Error ? e.message : JSON.stringify(e);
            const errStack = e instanceof Error ? e.stack : '';
            this.log.warn('Error in go.e processStatusObjectAPIV1 : ' + JSON.stringify(errMsg) + '; Stack: ' + errStack);
        }
    }

    /**
     *
     * @param {string} id
     * @param {string | number | boolean} value
     */
    setValueAPIV1(id, value) {
        this.log.info('Set API-V1 value ' + value + ' of id ' + id);

        axios.get('http://' + this.config.serverName + '/mqtt?payload=' + id + '=' + value)
            .then(o => {
                this.log.debug(o.status + ' with message: ' + o.statusText);
                this.processStatusObjectAPIV1(o.data);
            })
            .catch(err => {
                this.log.error(err.message + ' at ' + id + ' / ' + value);
            });
    }

    /**
     * Set values via API Version 2
     * @param {string} id
     * @param {string | number | boolean | array} value
     * @param {string} stateName
     */
    setValueAPIV2(id, value, stateName) {
        this.log.info('Set API-V2 value ' + value + ' of id ' + id);

        if(typeof value === 'string') {
            value = '"' + value + '"';
        }
        this.log.debug('call ' + 'http://' + this.config.serverName + '/api/set?' + id + '=' + value);
        return axios.get('http://' + this.config.serverName + '/api/set?' + id + '=' + value)
            .then(o => {
                this.log.debug(o.status + ' with message: ' + o.statusText);

                // this.processStatusObjectAPIV2(o.data);
                // Response of V2 does not have all data.
                // thats why state is set to state ack=true here
                this.setState(stateName, {ack:true});
            })
            .catch(err => {
                this.log.error(err.message + ' at ' + id + ' / ' + value + ' with error message ' + JSON.stringify(err));
            });
    }

    /**
     * get a number from a foreign object id or reply with a default value
     * @param {string} ObjectId
     * @param {number} defaultValue
     * @returns number
     */
    async getNumberFromForeignObjectId(ObjectId, defaultValue = 0) {
        try {
            const obj = await this.getForeignStateAsync(ObjectId);
            if(obj != null && obj != undefined && obj.val != null) {
                return parseInt(obj.val.toString(), 10);
            } else {
                return defaultValue;
            }
        } catch (err) {
            this.log.silly('Foreign Object error: ' + err);
            return defaultValue;
        }
    }

    /**
     * get current level settings and return as array
     *
     */
    async getCurrentAmpLevelArray() {

        const valueArr = [0,0,0,0,0];

        try{
            const Level1 = await this.getStateAsync('Settings.CurrentLevel1');
            if(Level1 !== undefined && Level1 != null && Level1.val != null) {
                valueArr[0] = parseInt(Level1.val.toString());
            }
            const Level2 = await this.getStateAsync('Settings.CurrentLevel2');
            if(Level2 !== undefined && Level2 != null && Level2.val != null) {
                valueArr[1] = parseInt(Level2.val.toString());
            }
            const Level3 = await this.getStateAsync('Settings.CurrentLevel3');
            if(Level3 !== undefined && Level3 != null && Level3.val != null) {
                valueArr[2] = parseInt(Level3.val.toString());
            }
            const Level4 = await this.getStateAsync('Settings.CurrentLevel4');
            if(Level4 !== undefined && Level4 != null && Level4.val != null) {
                valueArr[3] = parseInt(Level4.val.toString());
            }
            const Level5 = await this.getStateAsync('Settings.CurrentLevel5');
            if(Level5 !== undefined && Level5 != null && Level5.val != null) {
                valueArr[4] = parseInt(Level5.val.toString());
            }
        } catch(e)
        // eslint-disable-next-line no-empty
        { }
        return valueArr;
    }

}

// @ts-ignore parent is a valid property on module
if (module.parent) {
    // Export the constructor in compact mode
    /**
     * @param {Partial<utils.AdapterOptions>} [options={}]
     */
    module.exports = (options) => new GoE(options);
} else {
    // otherwise start the instance directly
    new GoE();
}
//# sourceMappingURL=main.js.map