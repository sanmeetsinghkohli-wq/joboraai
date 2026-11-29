import { NextRequest, NextResponse } from 'next/server';
import { setCookie, comparePassword, generateToken, usersStore, withUserData } from '../_lib';

export const dynamic = 'force-dynamic';

async function POST_handler(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { success: false, error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    await usersStore.load(normalizedEmail);
    const found =
      usersStore.get(normalizedEmail) ||
      Array.from(usersStore.values()).find((u) => u.email === normalizedEmail);
    // A deleted account leaves only a data-free marker and can never sign in.
    const userData = found && !(found as { deleted?: boolean }).deleted && found.passwordHash ? found : undefined;

    if (!userData) {
      return NextResponse.json(
        { success: false, error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const valid = await comparePassword(password, userData.passwordHash);
    if (!valid) {
      return NextResponse.json(
        { success: false, error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    const token = generateToken(
      userData.id,
      userData.firstName,
      userData.email,
      userData.emailVerified
    );

    const res = NextResponse.json({
      success: true,
      message: 'Login successful',
      user: {
        id: userData.id,
        email: userData.email,
        firstName: userData.firstName,
        lastName: userData.lastName,
        emailVerified: userData.emailVerified,
        onboardingCompleted: userData.onboardingCompleted,
      },
      token,
    });

    setCookie(res, 'access_token', token);
    setCookie(res, 'session', token);

    return res;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export const POST = withUserData(POST_handler);
