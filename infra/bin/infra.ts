import { App } from 'aws-cdk-lib';
import { createStacks } from '../lib/app-stacks.js';

createStacks(new App(), { deployRegion: process.env.CDK_DEFAULT_REGION });
