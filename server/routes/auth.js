const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const crypto = require('crypto');

// Helper to send token response
const sendTokenResponse = (user, statusCode, res) => {
    // Create token
    const token = jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRE || '30d'
    });

    const options = {
        expires: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
    };

    if (process.env.NODE_ENV === 'production') {
        options.secure = true;
    }

    res
        .status(statusCode)
        .cookie('token', token, options)
        .json({
            success: true,
            token,
            user: {
                id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                name: `${user.firstName} ${user.lastName}`,
                email: user.email,
                role: user.role,
                designation: user.designation,
                onboardingStatus: user.onboardingStatus,
                profilePicture: user.profilePicture
            }
        });
};

// @desc    Login user
// @route   POST /api/v1/auth/login
// @access  Public
router.post('/login', async (req, res, next) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ success: false, message: 'Please provide an email and password' });
        }

        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        const user = await User.findOne({ email: normalizedEmail }).select('+password');

        if (!user) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        const isMatch = await user.matchPassword(password);

        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Invalid credentials' });
        }

        // Check if user is active
        if (user.status !== 'ACTIVE') {
            return res.status(401).json({ success: false, message: 'Your account is no longer active. Please contact HR.' });
        }

        sendTokenResponse(user, 200, res);
    } catch (error) {
        next(error);
    }
});

// @desc    Register super admin (Initial setup ONLY)
// @route   POST /api/v1/auth/setup
// @access  Public
router.post('/setup', async (req, res, next) => {
    try {
        const expected = process.env.INITIAL_ADMIN_SETUP_TOKEN || '';
        const supplied = req.get('x-initial-admin-token') || '';
        const a = Buffer.from(expected);
        const b = Buffer.from(supplied);
        if (!expected) return res.status(503).json({ success: false, message: 'Initial admin setup is disabled' });
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const adminExists = await User.exists({ role: 'SUPER_ADMIN' });
        if (adminExists) {
            return res.status(409).json({ success: false, message: 'Setup already completed. Super Admin exists.' });
        }

        const { firstName, lastName, email, password } = req.body || {};
        const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
        if (typeof firstName !== 'string' || firstName.trim().length < 1 ||
            typeof lastName !== 'string' || lastName.trim().length < 1 ||
            !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(normalizedEmail) ||
            typeof password !== 'string' || password.length < 12 || password.length > 128) {
            return res.status(400).json({ success: false, message: 'Provide a valid name, email, and password of 12–128 characters.' });
        }

        const user = await User.create({
            employeeId: 'HEMS-0001',
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: normalizedEmail,
            password,
            role: 'SUPER_ADMIN'
        });

        return sendTokenResponse(user, 201, res);
    } catch (error) {
        next(error);
    }
});
// @desc    Forgot password
// @route   POST /api/v1/auth/forgotpassword
// @access  Public
router.post('/forgotpassword', async (req, res, next) => {
    try {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!email) return res.status(400).json({ success: false, message: 'Please provide an email address' });
        const user = await User.findOne({ email });

        if (user) {
            const resetToken = user.getResetPasswordToken();
            await user.save({ validateBeforeSave: false });
            const resetUrl = `${process.env.CLIENT_URL || 'http://localhost:5173'}/reset-password/${resetToken}`;
            const message = `You are receiving this email because a password reset was requested. Use this link to reset your password:\n\n ${resetUrl}\n\nIf you did not request this, ignore this email. The link expires in 10 minutes.`;
            try {
                await sendEmail({ email: user.email, subject: 'Password reset token', message });
            } catch (err) {
                user.resetPasswordToken = undefined;
                user.resetPasswordExpire = undefined;
                await user.save({ validateBeforeSave: false });
                console.error('Password reset email failed:', err.message);
            }
        }

        // Same response for existing and unknown emails to prevent account enumeration.
        return res.status(200).json({ success: true, message: 'If the account exists, a password reset email has been sent.' });
    } catch (error) {
        next(error);
    }
});
// @desc    Reset password
// @route   PUT /api/v1/auth/resetpassword/:resettoken
// @access  Public
router.put('/resetpassword/:resettoken', async (req, res, next) => {
    try {
        // Get hashed token
        const resetPasswordToken = crypto
            .createHash('sha256')
            .update(req.params.resettoken)
            .digest('hex');

        const user = await User.findOne({
            resetPasswordToken,
            resetPasswordExpire: { $gt: Date.now() }
        });

        if (!user) {
            return res.status(400).json({ success: false, message: 'Invalid token' });
        }

        // Enforce a strong password before saving the new credential.
        const newPassword = req.body?.password;
        if (typeof newPassword !== 'string' || newPassword.length < 12 || newPassword.length > 128) {
            return res.status(400).json({ success: false, message: 'Password must be 12–128 characters' });
        }
        user.password = newPassword;
        user.resetPasswordToken = undefined;
        user.resetPasswordExpire = undefined;
        await user.save();

        sendTokenResponse(user, 200, res);
    } catch (error) {
        next(error);
    }
});

module.exports = router;
