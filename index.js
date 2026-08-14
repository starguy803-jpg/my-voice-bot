const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js');
const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType, NoSubscriberBehavior } = require('@discordjs/voice');
const gtts = require('gtts');
const path = require('path');
const fs = require('fs');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');

ffmpeg.setFfmpegPath(ffmpegStatic);

const client = new Client({ 
    intents: [
        GatewayIntentBits.Guilds, 
        GatewayIntentBits.GuildVoiceStates, 
        GatewayIntentBits.GuildMessages, 
        GatewayIntentBits.MessageContent
    ] 
});

const activeSessions = new Map(); 

client.once('ready', async () => {
    console.log(`\x1b[32m[SUCCESS]\x1b[0m Bot is online as ${client.user.tag}!`);

    const commands = [
        new SlashCommandBuilder().setName('join').setDescription('Make the bot join your voice channel and read text.'),
        new SlashCommandBuilder().setName('leave').setDescription('Make the bot disconnect from the voice channel.')
    ];

    const rest = new REST({ version: '10' }).setToken(client.token);
    try {
        await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
        console.log('Commands updated.');
    } catch (error) {
        console.error(error);
    }
});

client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === 'join') {
        const voiceChannel = interaction.member.voice.channel;
        if (!voiceChannel) return interaction.reply({ content: 'Join a VC first!', ephemeral: true });

        const connection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: voiceChannel.guild.id,
            adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        });

        const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
        connection.subscribe(player);

        activeSessions.set(interaction.guildId, {
            voiceChannelId: voiceChannel.id, // Track the voice channel directly
            connection: connection,
            player: player,
            queue: [],
            isSpeaking: false,
            timeoutId: null
        });

        await interaction.reply(`Joined ${voiceChannel.name}! I will dynamically read text from this voice room.`);
    }

    if (interaction.commandName === 'leave') {
        const session = activeSessions.get(interaction.guildId);
        if (!session) return interaction.reply({ content: 'I am not in a VC!', ephemeral: true });
        if (session.timeoutId) clearTimeout(session.timeoutId);
        session.connection.destroy();
        activeSessions.delete(interaction.guildId);
        await interaction.reply('Bye-bye!');
    }
});

function speakQueue(guildId) {
    const session = activeSessions.get(guildId);
    if (!session || session.queue.length === 0 || session.isSpeaking) return;

    session.isSpeaking = true;
    const text = session.queue.shift();
    const filepath = path.join(__dirname, `tts_${guildId}.mp3`);
    
    // Set to British English ('en-uk')
    const speech = new gtts(text, 'en-uk');

    speech.save(filepath, () => {
        if (!activeSessions.has(guildId)) return; 
        
        const pcmStream = ffmpeg(filepath).toFormat('s16le').audioChannels(2).audioFrequency(48000).pipe();
        const resource = createAudioResource(pcmStream, { inputType: StreamType.Raw });
        session.player.play(resource);

        const checkState = () => {
            session.isSpeaking = false;
            setTimeout(() => { speakQueue(guildId); }, 250);
        };

        session.player.once(AudioPlayerStatus.Idle, checkState);
        session.player.once('error', checkState);
    });
}

client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;
    
    const session = activeSessions.get(message.guildId);
    if (!session) return;

    // Get the voice channel details of the bot itself
    const botVoiceState = message.guild.members.me.voice;
    
    // DYNAMIC MATCHING FILTER: 
    // Check if the message was sent inside the text chat of the voice channel the bot is currently in
    if (botVoiceState && botVoiceState.channelId === message.channelId) {
        const cleanText = `${message.member.displayName} says: ${message.content}`;
        session.queue.push(cleanText);
        speakQueue(message.guildId);
    }
});

client.on('voiceStateUpdate', (oldState, newState) => {
    const session = activeSessions.get(oldState.guild.id);
    if (!session) return;

    if (oldState.member.id === client.user.id) {
        // If the bot is dragged/moved to a different VC, update our session tracking details automatically
        if (newState.channelId) {
            session.voiceChannelId = newState.channelId;
        } else {
            if (session.timeoutId) clearTimeout(session.timeoutId);
            activeSessions.delete(oldState.guild.id);
            return;
        }
    }

    const botVoiceChannel = oldState.guild.channels.cache.get(session.voiceChannelId);
    if (!botVoiceChannel) return;

    const humanMembers = botVoiceChannel.members.filter(m => !m.user.bot).size;
    if (humanMembers === 0) {
        if (!session.timeoutId) {
            session.timeoutId = setTimeout(() => {
                session.connection.destroy();
                activeSessions.delete(oldState.guild.id);
            }, 5 * 60 * 1000); 
        }
    } else {
        if (session.timeoutId) {
            clearTimeout(session.timeoutId);
            session.timeoutId = null;
        }
    }
});

// Paste your secret password between the quotes below!
client.login('MTUzNzcxNzAwNDYzMzM4MjkzMg.GkC1mx.GJCD3mTHqzWPAFEytq7lAIOFYZnFaP6MPhPoPI');
