import {withFreshSources} from './fresh-sources.mjs';
import {prepareTestSources,run,source} from './rust-source.mjs';
prepareTestSources();
withFreshSources(source,source+'/target/.docwork-lib-tests.json',()=>run('cargo',['test','-p','rhwp','--lib'],{CARGO_PROFILE_TEST_OPT_LEVEL:'1'}));
