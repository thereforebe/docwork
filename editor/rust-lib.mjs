import {prepareTestSources,run} from './rust-source.mjs';
prepareTestSources();
run('cargo',['test','-p','rhwp','--lib'],{CARGO_PROFILE_TEST_OPT_LEVEL:'1'});
