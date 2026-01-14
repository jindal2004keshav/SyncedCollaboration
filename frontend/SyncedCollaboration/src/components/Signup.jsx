import {useState} from 'react';
import {api} from '../api/axios';
import {useNavigate} from 'react-router-dom';
import {useAuth} from '../context/AuthProvider';

const Signup = () => {

    const navigate = useNavigate();
    const {setAuth} = useAuth();
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);
        
        try {
            const res = await api.post('/api/v1/users/signup', {name, email, password});
            if(res.data?.data?.user) {
                setAuth({ user: res.data.data.user });
                setIsLoading(false);
                navigate('/');
            }
            else {
                setError(res.data?.message || 'Signup failed. Please try again.');
                setIsLoading(false);
            }
        }
        catch (err) {
            const errorMessage = err?.response?.data?.message || 'Signup failed. Please try again.';
            setError(errorMessage);
            console.log(err);
        } finally {
            setIsLoading(false);
        }
    }

    return (
        <>
        <h1> Signup Page </h1>
        <form onSubmit={handleSubmit}>
            {error && <div style={{color: 'red', marginBottom: '10px'}}>{error}</div>}
            <input type="text" placeholder="Enter your name" value={name} onChange={(e) => setName(e.target.value)} required />
            <input type="email" placeholder="Enter your email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input type="password" placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <button type="submit" disabled={isLoading}>{isLoading ? 'Signing up...' : 'Signup'}</button>
        </form>
        </>
    )
}

export default Signup;
